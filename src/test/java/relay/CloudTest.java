package relay;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import java.net.URI;
import software.amazon.awssdk.services.dynamodb.DynamoDbClient;
import software.amazon.awssdk.services.dynamodb.model.*;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.auth.credentials.*;
import static relay.Operations.*;

class CloudTest {
    @Test void gateway() throws Exception {
        var cloud=new Cloud(new Memory());
        var claims=new HashMap<String,String>();
        var event=Map.<String,Object>of("rawPath","/api/v1/receive","headers",Map.of("idempotency-key","receipt01"),
            "body","item=jacket&quantity=10","requestContext",Map.of("http",Map.of("method","POST"),
            "authorizer",Map.of("jwt",Map.of("claims",claims))));
        assertEquals(401,cloud.handle(event).get("statusCode"));
        claims.put("token_use","access"); claims.put("sub","user");
        claims.put("cognito:groups","[VOLUNTEER, COORDINATOR]");
        assertEquals(403,cloud.handle(event).get("statusCode"));
        claims.put("cognito:groups","UNKNOWN");
        assertEquals(403,cloud.handle(event).get("statusCode"));
        claims.put("cognito:groups","[VOLUNTEER]");
        assertEquals(403,cloud.handle(event).get("statusCode"));
        claims.put("cognito:groups","[COORDINATOR]");
        assertEquals(200,cloud.handle(event).get("statusCode"));
        claims.put("token_use","id");
        assertEquals(401,cloud.handle(event).get("statusCode"));
    }
    @Test @org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="LOCAL_DYNAMO",matches="true")
    void database() throws Exception {
        try(var db=DynamoDbClient.builder().endpointOverride(URI.create("http://localhost:8000"))
            .region(Region.AP_SOUTH_1).credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create("local","local"))).build()) {
            String table="test"+System.nanoTime();
            db.createTable(b->b.tableName(table).billingMode(BillingMode.PAY_PER_REQUEST)
                .attributeDefinitions(AttributeDefinition.builder().attributeName("pk").attributeType(ScalarAttributeType.S).build())
                .keySchema(KeySchemaElement.builder().attributeName("pk").keyType(KeyType.HASH).build()));
            var store=new Cloud.Dynamo(db,table);
            var ops=new Operations(store);
            var desk=new Actor("desk",Role.COORDINATOR);
            var receipt=new Command("receive","","blanket","",5);
            ops.execute(desk,"receipt1",receipt);
            var one=store.read();
            ops.execute(desk,"receipt2",receipt);
            assertFalse(store.replace(one,one));
            assertFalse(store.replace(State.empty(),one));
            assertEquals(1,ops.execute(desk,"receipt1",receipt).revision());
            assertEquals(10,store.read().inventory().get("blanket").available());

            var need=ops.execute(desk,"request1",new Command("request","","blanket","North",10));
            var job=ops.execute(desk,"reserve1",new Command("reserve",need.id(),"","",10));
            for(int i=0;i<100;i++) ops.execute(Checks.driver(i),"register",new Command("register","","","",10));
            var winners=Checks.race(i->ops.execute(Checks.driver(i),"claim001",new Command("claim",job.id(),"","",0)));
            assertEquals(1,winners.size());
            var state=new Cloud.Dynamo(db,table).read();
            assertEquals(Checks.driver(winners.getFirst()).id(),state.assignments().get(job.id()).driver());
            assertEquals(105,state.revision());
            assertEquals(10,state.inventory().get("blanket").reserved());
            System.out.println("DynamoDB Local: 100 drivers, 1 successful claim, 10 units reserved");
        }
    }
}
