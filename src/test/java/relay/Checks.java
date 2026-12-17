package relay;

import static relay.Operations.*;
import java.util.*;
import java.util.concurrent.*;

public class Checks {
    static Actor admin = new Actor("desk",Role.COORDINATOR);
    static Actor shelter = new Actor("north",Role.SHELTER);
    static Actor driver(int i) { return new Actor("driver"+i,Role.VOLUNTEER); }
    static Memory db = new Memory();
    static Operations ops = new Operations(db);
    static void check(boolean ok) { if (!ok) throw new AssertionError(); }
    static Receipt run(Actor a,String action,String id,int n) {
        return ops.execute(a,UUID.randomUUID().toString(),new Command(action,id,"blanket","North",n));
    }
    static void reject(int code,Runnable call) {
        var before=db.read();
        try { call.run(); throw new AssertionError("Expected "+code); }
        catch(Failure f) { check(f.code==code && db.read()==before); }
    }
    static List<Integer> race(java.util.function.IntConsumer work) throws Exception {
        var ready=new CountDownLatch(100);
        var start=new CountDownLatch(1);
        var winners=new ConcurrentLinkedQueue<Integer>();
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            var futures=new ArrayList<Future<?>>();
            for(int i=0;i<100;i++) {
                int who=i;
                futures.add(pool.submit(()->{
                    ready.countDown(); start.await();
                    try { work.accept(who); winners.add(who); }
                    catch(Failure f) { check(f.code==409); }
                    return null;
                }));
            }
            ready.await(); start.countDown();
            for(var f:futures) f.get();
        }
        return List.copyOf(winners);
    }
    public static void main(String[] args) throws Exception {
        reject(403,()->run(shelter,"receive","",20));
        reject(400,()->run(admin,"receive","",-1));
        Command receipt=new Command("receive","","blanket","",20);
        var first=ops.execute(admin,"unique01",receipt);
        check(first.equals(ops.execute(admin,"unique01",receipt)));
        reject(409,()->ops.execute(admin,"unique01",new Command("receive","","blanket","",1)));
        String r=run(shelter,"request","",30).id();
        reject(403,()->run(new Actor("other",Role.SHELTER),"resize",r,21));
        check(race(i->run(admin,"reserve",r,20)).size()==1);
        var job=db.read().assignments().keySet().iterator().next();
        reject(409,()->run(shelter,"resize",r,10));
        run(admin,"cancel",job,0);
        run(shelter,"resize",r,20);
        var id=run(admin,"reserve",r,20).id();
        reject(409,()->run(driver(0),"claim",id,0));
        for(int i=0;i<100;i++) run(driver(i),"register","",20);
        var wins=race(i->run(driver(i),"claim",id,0));
        check(wins.size()==1);
        Actor winner=driver(wins.getFirst());
        reject(403,()->run(driver((wins.getFirst()+1)%100),"pickup",id,0));
        reject(409,()->run(winner,"deliver",id,0));
        run(winner,"pickup",id,0);
        reject(409,()->run(admin,"cancel",id,0));
        run(winner,"deliver",id,0);
        reject(409,()->run(winner,"deliver",id,0));
        check(db.read().inventory().get("blanket").equals(new Stock(20,0,0,0,20)));
        check(db.read().requests().get(r).delivered()==20);
        check(db.read().audit().size()==109);
        System.out.println("PASS: reservation and claim races (100 contenders each), roles, retries, stock and lifecycle");
    }
}
