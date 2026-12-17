package relay;

import java.util.*;
import java.nio.charset.StandardCharsets;
import com.fasterxml.jackson.databind.*;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.*;
import static relay.Operations.*;

public final class Cloud {
    static final ObjectMapper JSON=new ObjectMapper();
    static final class Dynamo implements Store {
        private final DynamoDbClient client;
        private final String table;
        Dynamo(DynamoDbClient client,String table) { this.client=client; this.table=table; }
        private final Map<String,AttributeValue> key=Map.of("pk",AttributeValue.fromS("centre"));
        public State read() {
            var row=client.getItem(b->b.tableName(table).consistentRead(true).key(key)).item();
            if (row.isEmpty()) return State.empty();
            try { return JSON.readValue(row.get("payload").s(),State.class); }
            catch(Exception e) { throw new IllegalStateException("Cannot read centre",e); }
        }
        public boolean replace(State before,State after) {
            String payload;
            try { payload=JSON.writeValueAsString(after); }
            catch(Exception e) { throw new IllegalStateException(e); }
            require(payload.getBytes(StandardCharsets.UTF_8).length<380000,507,"Pilot storage limit reached");
            var item=new HashMap<>(key);
            item.put("rev",AttributeValue.fromN(Long.toString(after.revision())));
            item.put("payload",AttributeValue.fromS(payload));
            var put=PutItemRequest.builder().tableName(table).item(item);
            if (before.revision()==0) put.conditionExpression("attribute_not_exists(pk)");
            else put.conditionExpression("rev = :v").expressionAttributeValues(
                Map.of(":v",AttributeValue.fromN(Long.toString(before.revision()))));
            try { client.putItem(put.build()); return true; }
            catch (ConditionalCheckFailedException stale) { return false; }
        }
    }

    private final Api api;
    public Cloud() { this(new Dynamo(DynamoDbClient.create(),System.getenv("TABLE_NAME"))); }
    Cloud(Store store) { api=new Api(store); }

    // HTTP API payload v2. The gateway validates issuer, audience and scope.
    public Map<String,Object> handle(Map<String,Object> event) throws Exception {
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
