package relay;

import java.util.*;
import java.nio.charset.StandardCharsets;
import com.fasterxml.jackson.databind.*;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.*;
import static relay.Operations.*;

public final class Cloud {
    static final ObjectMapper JSON=new ObjectMapper();
    /** Idempotency receipts only need to outlive realistic client retries. Audit events are kept forever. */
    static final long RECEIPT_TTL_SECONDS=7L*24*3600;
    static final class Dynamo implements Store {
        private final DynamoDbClient client;
        private final String table;
        private volatile State cache;
        Dynamo(DynamoDbClient client,String table) { this.client=client; this.table=table; }
        private Map<String,AttributeValue> key(String id){return Map.of("pk",AttributeValue.fromS(id));}
        private long revision(){
            var row=client.getItem(b->b.tableName(table).consistentRead(true).key(key("revision"))).item();
            return row.isEmpty()?0:Long.parseLong(row.get("rev").n());
        }
        // Strong reads on each page plus a fence around the whole scan prevent torn snapshots.
        public State read(){
            for(int attempt=0;attempt<8;attempt++){
                long before=revision();
                State last=cache;
                if(last!=null && last.revision()==before)return last;
                var stock=new HashMap<String,Stock>();
                var requests=new HashMap<String,Need>();
                var jobs=new HashMap<String,Job>();
                var drivers=new HashMap<String,Integer>();
                var audit=new ArrayList<Event>();
                var receipts=new HashMap<String,Receipt>();
                Weather weather=Weather.empty();
                for(var row:client.scanPaginator(ScanRequest.builder().tableName(table).consistentRead(true).build()).items()){
                    String pk=row.get("pk").s();
                    if(pk.equals("revision"))continue;
                    if(pk.equals("centre"))throw new IllegalStateException("Use a new ledger table for schema 2");
                    String id=pk.substring(2);
                    String json=row.get("payload").s();
                    try{
                        switch(pk.charAt(0)){
                            case 'S' -> stock.put(id,JSON.readValue(json,Stock.class));
                            case 'R' -> requests.put(id,JSON.readValue(json,Need.class));
                            case 'J' -> jobs.put(id,JSON.readValue(json,Job.class));
                            case 'V' -> drivers.put(id,JSON.readValue(json,Integer.class));
                            case 'A' -> audit.add(JSON.readValue(json,Event.class));
                            case 'I' -> receipts.put(id,JSON.readValue(json,Receipt.class));
                            case 'W' -> weather=JSON.readValue(json,Weather.class);
                            default -> throw new IllegalStateException("Unknown ledger record");
                        }
                    }catch(java.io.IOException e){throw new IllegalStateException(e);}
                }
                if(revision()==before){
                    audit.sort(Comparator.comparingLong(Event::revision));
                    var state=new State(before,Map.copyOf(stock),Map.copyOf(requests),Map.copyOf(jobs),
                        Map.copyOf(drivers),List.copyOf(audit),Map.copyOf(receipts),weather);
                    cache=state;
                    return state;
                }
            }
            throw new Failure(409,"Ledger busy. Refresh");
        }
        private void put(List<TransactWriteItem> tx,String pk,Object record){ put(tx,pk,record,0); }
        private void put(List<TransactWriteItem> tx,String pk,Object record,long expiresAt){
            var row=new HashMap<>(key(pk));
            if(expiresAt>0)row.put("ttl",AttributeValue.fromN(Long.toString(expiresAt)));
            try{row.put("payload",AttributeValue.fromS(JSON.writeValueAsString(record)));}
            catch(Exception e){throw new IllegalStateException(e);}
            tx.add(TransactWriteItem.builder().put(Put.builder().tableName(table).item(row).build()).build());
        }
        private <T> void diff(List<TransactWriteItem> tx,String prefix,Map<String,T> before,Map<String,T> after){
            diff(tx,prefix,before,after,0);
        }
        private <T> void diff(List<TransactWriteItem> tx,String prefix,Map<String,T> before,Map<String,T> after,long ttlSeconds){
            long expiresAt=ttlSeconds>0?Operations.now()+ttlSeconds:0;
            after.forEach((k,v)->{if(!v.equals(before.get(k)))put(tx,prefix+"#"+k,v,expiresAt);});
        }
        public boolean replace(State before,State after){
            var tx=new ArrayList<TransactWriteItem>();
            var row=new HashMap<>(key("revision"));
            row.put("rev",AttributeValue.fromN(Long.toString(after.revision())));
            var gate=Put.builder().tableName(table).item(row);
            if(before.revision()==0)gate.conditionExpression("attribute_not_exists(pk)");
            else gate.conditionExpression("rev = :v").expressionAttributeValues(
                Map.of(":v",AttributeValue.fromN(Long.toString(before.revision()))));
            tx.add(TransactWriteItem.builder().put(gate.build()).build());
            diff(tx,"S",before.inventory(),after.inventory());
            diff(tx,"R",before.requests(),after.requests());
            diff(tx,"J",before.assignments(),after.assignments());
            diff(tx,"V",before.volunteers(),after.volunteers());
            diff(tx,"I",before.receipts(),after.receipts(),RECEIPT_TTL_SECONDS);
            for(Event e:after.audit())if(e.revision()>before.revision())put(tx,"A#"+e.revision(),e);
            if(!before.forecast().equals(after.forecast()))put(tx,"W#Delhi",after.forecast());
            try {client.transactWriteItems(b->b.transactItems(tx));cache=after;return true;}
            catch(TransactionCanceledException e){
                if(e.cancellationReasons().stream().anyMatch(x->Set.of("ConditionalCheckFailed","TransactionConflict").contains(x.code())))return false;
                throw e;
            }
        }
    }

    private final Api api;
    private final Store store;
    public Cloud() { this(new Dynamo(DynamoDbClient.create(),System.getenv("TABLE_NAME"))); }
    Cloud(Store store) { this.store=store; api=new Api(store); }

    // HTTP API payload v2. The gateway validates issuer, audience and scope.
    public Map<String,Object> handle(Map<String,Object> event) throws Exception {
        if("aws.events".equals(event.get("source")) && !event.containsKey("requestContext")){
            new Operations(store).tick(Operations.now());
            return Map.of("ok",true);
        }
        Api.Response result;
        try {
            JsonNode root=JSON.valueToTree(event);
            String path=root.path("rawPath").asText();
            String method=root.at("/requestContext/http/method").asText();
            Actor actor=null;
            if (!(path.equals("/api/v1/health") && method.equals("GET"))) {
                var claims=new HashMap<String,String>();
                root.at("/requestContext/authorizer/jwt/claims").fields().forEachRemaining(e->claims.put(e.getKey(),e.getValue().asText()));
                actor=Api.authenticate(claims);
            }
            String body=root.path("body").asText("");
            if (root.path("isBase64Encoded").asBoolean()) body=new String(Base64.getDecoder().decode(body),StandardCharsets.UTF_8);
            result=api.handle(actor,method,path,body,root.at("/headers/idempotency-key").asText(""));
        } catch (Failure e) { result=new Api.Response(e.code,Map.of("error",e.getMessage())); }
        catch(RuntimeException e) {
            System.err.println("Operation failed: "+e.getClass().getSimpleName());
            result=new Api.Response(503,Map.of("error","Service unavailable. Retry with the same key"));
        }
        return Map.of("statusCode",result.status(),"headers",Map.of("content-type","application/json","cache-control","no-store"),
            "body",JSON.writeValueAsString(result.body()));
    }
}
