package relay;

import java.util.*;
import static relay.Operations.*;

public final class Planner {
    public record Place(String name,double lat,double lon) {}
    public static final Map<String,Place> zones=Map.of(
        "central",new Place("Connaught Place",28.6328,77.2197),
        "north",new Place("Kashmere Gate",28.6675,77.2285),
        "south",new Place("Saket",28.5245,77.2066),
        "east",new Place("Anand Vihar",28.6469,77.3160),
        "west",new Place("Rajouri Garden",28.6490,77.1227),
        "southwest",new Place("Dwarka",28.5921,77.0460));
    static String key(String centre,String item) {
        return centre.equals("central")?item:centre+"/"+item;
    }
    static int gap(Need r) { return r.required()-r.committed()-r.delivered(); }
    static int available(State s,String item) {
        return zones.keySet().stream().map(z->s.inventory().get(key(z,item)))
            .filter(Objects::nonNull).mapToInt(Stock::available).sum();
    }
    static double km(String a,String b) {
        Place x=zones.get(a),y=zones.get(b);
        return Math.hypot((x.lat-y.lat)*111.2,(x.lon-y.lon)*97.6);
    }
    public record Line(String request,String centre,int quantity,int score,double distance) {}
    public record Plan(String strategy,List<Line> lines,int supplied,int urgentUnits,int reached,double km) {}
    public record Comparison(String token,Plan recommended,Plan first,Plan largest) {}
    static int score(Need r,int cold,long now){
        int due=r.deadline()<=now?25:r.deadline()<=now+21600?20:r.deadline()<=now+43200?12:5;
        return due + 30*gap(r)/r.required() + 10*r.risk() + cold*r.risk()/3;
    }
    static Comparison compare(State s,long now) {
        int cold=s.forecast().cold(now);
        var chosen=plan(s,"Priority",cold,now);
        return new Comparison(s.revision()+"-"+Integer.toUnsignedString(chosen.hashCode()),chosen,
            plan(s,"First received",cold,now),plan(s,"Largest gap",cold,now));
    }
    // Equal first round capped by demand, then descending priority.
    static Plan plan(State s,String mode,int cold,long now) {
        var lines=new ArrayList<Line>();
        Set<String> served=new HashSet<>();
        int supplied=0,urgent=0;
        double distance=0;
        for(String item:List.of("blanket","jacket")) {
            var ids=new ArrayList<String>();
            s.requests().forEach((id,r)->{if(item.equals(r.item())&&gap(r)>0)ids.add(id);});
            if(ids.isEmpty())continue;
            var needs=s.requests();
            Comparator<String> order=Comparator.comparingLong(id->Long.parseLong(id.substring(1)));
            boolean smart=mode.equals("Priority");
            if(smart) order=Comparator.<String>comparingInt(id->-needs.get(id).risk())
                .thenComparingInt(id->-score(needs.get(id),cold,now)).thenComparing(order);
            if(mode.equals("Largest gap")) order=Comparator.<String>comparingInt(id->-gap(needs.get(id))).thenComparing(order);
            ids.sort(order);
            Map<String,Integer> pool=new TreeMap<>(),amount=new LinkedHashMap<>();
            for(String z:zones.keySet()){
                var stock=s.inventory().get(key(z,item));
                if(stock!=null && stock.available()>0)pool.put(z,stock.available());
            }
            int remaining=available(s,item);
            // Reserve fairness shares within each exposure tier, never at the expense
            // of a higher tier. Allocate the remainder by deadline-weighted score.
            for(String id:ids)amount.put(id,0);
            if(smart){
                int budget=remaining;
                for(int risk=3;risk>=1;risk--){
                    final int tier=risk;
                    var group=ids.stream().filter(id->needs.get(id).risk()==tier).toList();
                    if(group.isEmpty())continue;
                    int demand=group.stream().mapToInt(id->gap(needs.get(id))).sum();
                    int tierBudget=Math.min(budget,demand);
                    int floor=tierBudget>=group.size()?Math.max(1,tierBudget/group.size()/2):0;
                    for(String id:group){
                        int share=Math.min(floor,gap(needs.get(id)));
                        amount.put(id,share);remaining-=share;
                    }
                    budget-=tierBudget;
                }
            }
            for(String id:ids) {
                var r=needs.get(id);
                int extra=Math.min(remaining,gap(r)-amount.get(id));
                remaining-=extra;
                int count=amount.get(id)+extra;
                while(count>0) {
                    // Prefer a single feasible pickup over splitting a request across centres.
                    // Within that choice retain nearest-centre routing and stable ties.
                    final int needed=count;
                    String z=pool.keySet().stream().min(Comparator
                        .comparingInt((String p)->!smart || pool.get(p)>=needed?0:1)
                        .thenComparingDouble(p->km(r.zone(),p)).thenComparing(p->p)).orElseThrow();
                    int n=Math.min(count,pool.get(z));
                    double d=km(z,r.zone());
                    lines.add(new Line(id,z,n,score(r,cold,now),Math.round(d*10)/10.0));
                    count-=n; supplied+=n; served.add(id); distance+=d;
                    if(r.risk()==3)urgent+=n;
                    if(pool.merge(z,-n,Integer::sum)==0)pool.remove(z);
                }
            }
        }
        return new Plan(mode,lines,supplied,urgent,served.size(),Math.round(distance*10)/10.0);
    }
}
