package relay;

import java.util.*;
import static relay.Checks.*;
import static relay.Operations.*;

public class PlanningChecks {
    public static void main(String[] args){
        String csv="time,temperature_2m_min (°C)\n1970-01-01,2.2\n1970-01-02,5\n1970-01-03,7";
        Weather w=Weather.parse(csv,1);
        check(w.cold(60)==15 && w.cold(21602)==0);
        try {Weather.parse(csv.replace("2.2","NaN"),1);throw new AssertionError();}
        catch(IllegalArgumentException ok){}
        String low=ops.execute(shelter,"requestLo",new Command("request","","blanket","North",20,"north",1,48)).id();
        String high=ops.execute(shelter,"requestHi",new Command("request","","blanket","South",20,"south",3,3)).id();
        ops.execute(admin,"receive1",new Command("receive","","blanket","",12,"south",2,24));
        ops.execute(admin,"receive2",new Command("receive","","blanket","",8,"north",2,24));
        var first=Planner.compare(db.read(),now());
        check(first.recommended().supplied()==20 && first.recommended().reached()==1);
        check(first.recommended().urgentUnits()==20 && first.first().urgentUnits()==0);
        check(first.recommended().lines().getFirst().centre().equals("south"));
        check(alerts(db.read(),now()).size()==1);
        reject(403,()->run(shelter,"approve",first.token(),0));
        run(shelter,"resize",high,16);
        reject(409,()->run(admin,"approve",first.token(),0));
        var plan=Planner.compare(db.read(),now());
        Command approve=new Command("approve",plan.token(),"","",0);
        var saved=ops.execute(admin,"approve01",approve);
        check(saved.equals(ops.execute(admin,"approve01",approve)));
        check(Planner.available(db.read(),"blanket")==0);
        String job=db.read().assignments().keySet().iterator().next();
        run(admin,"cancel",job,0);
        check(Planner.compare(db.read(),now()).recommended().supplied()>0);
        var old=db.read();
        var jobs=new HashMap<String,Job>();
        old.assignments().forEach((id,j)->jobs.put(id,new Job(j.request(),j.quantity(),j.status(),j.driver(),j.centre(),now()-1)));
        db.replace(old,new State(old.revision(),old.inventory(),old.requests(),jobs,old.volunteers(),old.audit(),
            old.receipts(),new Weather(now(),now(),w.lows())));
        ops.tick(now());ops.tick(now());
        check(Planner.available(db.read(),"blanket")==20);
        check(db.read().requests().get(low).committed()==0);
        System.out.println("PASS: multi-centre fairness, stale approval, expiry, reallocation, weather and baseline comparison");
    }
}
