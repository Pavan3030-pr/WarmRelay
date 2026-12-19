package relay;

import java.util.List;
import java.util.Random;

import static relay.Operations.*;
import static relay.Checks.check;

/** A repeatable mix of donations, shortages, competing shelters and releases. */
public final class InventoryChecks {
    private static void recoveryChecks() {
        var db=new Memory();
        var ops=new Operations(db);
        var desk=new Actor("desk",Role.COORDINATOR);
        var first=new Actor("first",Role.VOLUNTEER);
        var second=new Actor("second",Role.VOLUNTEER);
        ops.execute(desk,"receive_1",new Command("receive","","blanket","",20));
        String request=ops.execute(desk,"request_1",new Command("request","","blanket","Shelter",20)).id();
        String job=ops.execute(desk,"reserve_1",new Command("reserve",request,"","",20)).id();
        ops.execute(first,"register_1",new Command("register","","","",20));
        ops.execute(second,"register_2",new Command("register","","","",20));
        ops.execute(first,"claim_001",new Command("claim",job,"","",0));
        var reserved=db.read().inventory();
        ops.execute(desk,"reopen_01",new Command("reopen",job,"","",0));
        check(db.read().inventory().equals(reserved));
        check(db.read().assignments().get(job).status()==Status.OPEN);
        check(db.read().assignments().get(job).driver().isEmpty());
        ops.execute(first,"register_3",new Command("register","","","",1));
        ops.execute(second,"claim_002",new Command("claim",job,"","",0));
        ops.execute(second,"pickup_01",new Command("pickup",job,"","",0));
        var partial=new Command("partial",job,"","",12);
        var receipt=ops.execute(second,"partial_1",partial);
        check(receipt.equals(ops.execute(second,"partial_1",partial)));
        check(db.read().assignments().get(job).quantity()==8);
        check(db.read().requests().get(request).delivered()==12);
        check(db.read().requests().get(request).committed()==8);
        check(db.read().inventory().values().iterator().next().equals(new Stock(20,0,0,8,12)));
        ops.execute(second,"register_4",new Command("register","","","",8));
        try {
            ops.execute(first,"return_bad",new Command("return",job,"","",0));
            throw new AssertionError("Unauthorized return accepted");
        } catch(Failure e){check(e.code==403);}
        var returned=new Command("return",job,"","",0);
        var returnReceipt=ops.execute(desk,"return_01",returned);
        check(returnReceipt.equals(ops.execute(desk,"return_01",returned)));
        check(db.read().inventory().values().iterator().next().equals(new Stock(20,8,0,0,12)));
        check(db.read().requests().get(request).committed()==0);
        check(Planner.gap(db.read().requests().get(request))==8);
        check(db.read().assignments().get(job).status()==Status.CANCELLED);
        ops.execute(second,"register_5",new Command("register","","","",1));
        System.out.println("PASS: reassignment, partial delivery, physical return, capacity and retry reconciliation");
    }

    public static void main(String[] args) {
        recoveryChecks();
        var rng = new Random(17);
        var zones = Planner.zones.keySet().stream().sorted().toList();
        var desk = new Actor("desk", Role.COORDINATOR);
        int[] high = new int[3], reached = new int[3], transfers = new int[3];
        int totalHigh=0, more=0, less=0;
        for (int trial = 0; trial < 10000; trial++) {
            var db = new Memory();
            var ops = new Operations(db);
            int expected = 0;
            for (String item : List.of("blanket", "jacket")) {
                int received = 0, requested = 0;
                for (int i = 0; i < 8; i++) {
                    boolean donation = rng.nextBoolean();
                    int units = 1 + rng.nextInt(500);
                    if (donation) received += units;
                    else requested += units;
                    String zone = zones.get(rng.nextInt(zones.size()));
                    var cmd = new Command(donation ? "receive" : "request", "", item, "Shelter " + i,
                            units, zone, 1 + rng.nextInt(3), 1 + rng.nextInt(72));
                    ops.execute(desk, "input_" + item + i, cmd);
                }
                expected += Math.min(received, requested);
            }
            var before = db.read();
            var plans = Planner.compare(before, now());
            totalHigh+=before.requests().values().stream().filter(r->r.risk()==3).mapToInt(Need::required).sum();
            int upper=0;
            for(String item:List.of("blanket","jacket")){
                int urgentDemand=before.requests().values().stream()
                    .filter(r->r.risk()==3 && item.equals(r.item())).mapToInt(Planner::gap).sum();
                upper+=Math.min(urgentDemand,Planner.available(before,item));
            }
            check(plans.recommended().urgentUnits()==upper);
            // Lower tiers must never receive stock while higher tiers remain unfilled.
            // When enough stock exists for a fairness share, every request in that tier receives it.
            for(String item:List.of("blanket","jacket")){
                int budget=Planner.available(before,item);
                for(int risk=3;risk>=1;risk--){
                    final int tier=risk;
                    var group=before.requests().entrySet().stream()
                        .filter(e->item.equals(e.getValue().item()) && e.getValue().risk()==tier && Planner.gap(e.getValue())>0).toList();
                    if(group.isEmpty())continue;
                    int demand=group.stream().mapToInt(e->Planner.gap(e.getValue())).sum();
                    int allocated=Math.min(budget,demand);
                    int floor=allocated>=group.size()?Math.max(1,allocated/group.size()/2):0;
                    int actual=0;
                    for(var e:group){
                        int units=plans.recommended().lines().stream().filter(l->l.request().equals(e.getKey())).mapToInt(Planner.Line::quantity).sum();
                        check(units>=Math.min(floor,Planner.gap(e.getValue())));
                        actual+=units;
                    }
                    check(actual==allocated);
                    budget-=allocated;
                }
            }
            int delta=plans.recommended().urgentUnits()-plans.first().urgentUnits();
            if(delta>0)more++;
            if(delta<0)less++;
            int index=0;
            for (var plan : List.of(plans.recommended(), plans.first(), plans.largest())) {
                int covered=plan.lines().stream().filter(l->before.requests().get(l.request()).risk()==3)
                    .mapToInt(Planner.Line::quantity).sum();
                check(covered==plan.urgentUnits());
                check(plan.lines().stream().map(Planner.Line::request).distinct().count()==plan.reached());
                high[index]+=covered;
                reached[index]+=plan.reached();
                transfers[index++]+=plan.lines().size();
                check(plan.supplied() == expected);
                check(plan.lines().stream().mapToInt(Planner.Line::quantity).sum() == expected);
            }
            if (expected == 0) continue;
            var command = new Command("approve", plans.token(), "", "", 0);
            var receipt = ops.execute(desk, "approval", command);
            check(receipt.equals(ops.execute(desk, "approval", command)));
            var after = db.read();
            check(after.inventory().values().stream().mapToInt(Stock::reserved).sum() == expected);
            check(after.requests().values().stream().mapToInt(Need::committed).sum() == expected);
            for (var stock : after.inventory().values()) {
                check(stock.available() >= 0 && stock.available() + stock.reserved() == stock.received());
            }
            for (var need : after.requests().values()) check(Planner.gap(need) >= 0);
            for (String job : after.assignments().keySet()) {
                ops.execute(desk, "release_" + job, new Command("cancel", job, "", "", 0));
            }
            check(db.read().inventory().equals(before.inventory()));
            check(db.read().requests().equals(before.requests()));
        }
        System.out.printf("High-exposure demand %d. Priority vs arrival order: %d higher, %d equal, %d lower%n",
            totalHigh,more,10000-more-less,less);
        for(int i=0;i<3;i++)System.out.printf("%s | high-exposure units %d | requests reached %d | transfers %d%n",
            List.of("Priority","Arrival order","Largest gap").get(i),high[i],reached[i],transfers[i]);
        System.out.println("PASS: 10000 seeded allocation scenarios, approval retries and release reconciliation");
    }
}
