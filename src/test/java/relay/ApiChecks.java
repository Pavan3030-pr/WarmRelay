package relay;

import static relay.Operations.*;
import static relay.Checks.*;

public class ApiChecks {
    public static void main(String[] args) {
        var api=new Api(new Memory());
        Actor other=new Actor("south", Role.SHELTER);
        check(api.handle(null,"GET","/api/v1/dashboard","","").status()==401);
        check(api.handle(shelter,"POST","/api/v1/request","shelter=North+Gate&item=jacket&quantity=4","request1").status()==200);
        check(api.handle(other,"POST","/api/v1/resize","id=R1&quantity=8","resize01").status()==403);
        var south=Local.json(api.handle(other,"GET","/api/v1/dashboard","","").body());
        check(!south.contains("North Gate") && !south.contains("audit") && !south.contains("receipts"));
        var north=Local.json(api.handle(shelter,"GET","/api/v1/dashboard","","").body());
        check(north.contains("North Gate"));
        check(api.handle(admin,"POST","/api/v1/receive","item=jacket&quantity=4&quantity=7","receipt1").status()==400);
        check(api.handle(admin,"POST","/api/v1/receive","item=jacket&quantity=4","").status()==400);
        check(api.handle(admin,"POST","/api/v1/receive","item=jacket&quantity=4","receipt1").status()==200);
        check(api.handle(admin,"POST","/api/v1/reserve","id=R1&quantity=4","reserve1").status()==200);
        check(api.handle(shelter,"POST","/api/v1/reserve","id=R1&quantity=4","reserve2").status()==403);
        check(api.handle(driver(1),"POST","/api/v1/register","quantity=3","register1").status()==200);
        check(api.handle(driver(1),"POST","/api/v1/claim","id=A3","claim001").status()==409);
        check(api.handle(driver(1),"POST","/api/v1/register","quantity=4","register2").status()==200);
        check(api.handle(driver(1),"POST","/api/v1/claim","id=A3","claim002").status()==200);
        check(api.handle(driver(1),"POST","/api/v1/register","quantity=2","register3").status()==409);
        check(api.handle(driver(1),"POST","/api/v1/pickup","id=A3","pickup01").status()==200);
        check(api.handle(driver(1),"POST","/api/v1/register","quantity=2","register4").status()==409);
        check(api.handle(driver(1),"POST","/api/v1/deliver","id=A3","deliver1").status()==200);
        check(api.handle(driver(1),"POST","/api/v1/register","quantity=2","register5").status()==200);
        check(api.handle(admin,"POST","/api/v1/register","quantity=2","register6").status()==403);
        System.out.println("PASS: API isolation, malformed form, missing key, permission and capacity checks");
    }
}
