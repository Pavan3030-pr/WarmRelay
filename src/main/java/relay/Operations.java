package relay;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

public final class Operations {
    public enum Role { COORDINATOR, SHELTER, VOLUNTEER }
    public record Actor(String id, Role role) {}
    public enum Status { OPEN, CLAIMED, IN_TRANSIT, DELIVERED, CANCELLED }
    public record Stock(int received, int available, int reserved, int transit, int delivered) {}
    public record Need(String owner, String shelter, String item, int required, int committed, int delivered, String zone,int risk,long deadline) {}
    private static long assigned(Map<String,Job> jobs,String driver){
        return jobs.values().stream().filter(j->driver.equals(j.driver)
            && (j.status==Status.CLAIMED || j.status==Status.IN_TRANSIT))
            .mapToLong(Job::quantity).sum();
    }
    public record Job(String request, int quantity, Status status, String driver,String centre,long expires) {}
    public record Event(long revision, String time, String actor, String action, String id, int quantity) {}
    public record Command(String action, String id, String item, String shelter, int quantity,String centre,int risk,int hours) {
        public Command(String action,String id,String item,String shelter,int quantity){
            this(action,id,item,shelter,quantity,"central",2,24);
        }
    }
    public record Receipt(Command command, String id, long revision) {}
    public record State(long revision, Map<String,Stock> inventory, Map<String,Need> requests,
                        Map<String,Job> assignments, Map<String,Integer> volunteers,
                        List<Event> audit, Map<String,Receipt> receipts,Weather forecast) {
        public static State empty() {
            return new State(0, Map.of(), Map.of(), Map.of(), Map.of(), List.of(), Map.of(),Weather.empty());
        }
    }
    public interface Store {
        State read();
        boolean replace(State before, State after);
    }
    public static final class Memory implements Store {
        private final AtomicReference<State> state = new AtomicReference<>(State.empty());
        public State read() { return state.get(); }
        public boolean replace(State before, State after) { return state.compareAndSet(before, after); }
    }
    public static final class Failure extends RuntimeException {
        public final int code;
        public Failure(int code, String message) { super(message); this.code = code; }
    }
    static void require(boolean ok, int code, String message) {
        if (!ok) throw new Failure(code, message);
    }
    private static void allow(Actor a, Role... roles) {
        require(Arrays.asList(roles).contains(a.role()), 403, "Role cannot perform this operation");
    }
    private static <T> T find(Map<String,T> map, String id) {
        T value = map.get(id);
        require(value != null, 404, "Record not found");
        return value;
    }
    private final Store store;
    public Operations(Store store) { this.store = store; }

    static long now(){return Instant.now().getEpochSecond();}
    public static List<String> alerts(State s,long now){
        var messages=new ArrayList<String>();
        for(String item:List.of("blanket","jacket")){
            int needed=s.requests.values().stream().filter(r->r.item.equals(item)).mapToInt(Planner::gap).sum();
            int shortage=needed-Planner.available(s,item);
            if(shortage>0)messages.add(shortage+" more "+item+(shortage==1?"":"s")+" needed across the network");
        }
        s.assignments.forEach((id,j)->{
            if(j.status==Status.OPEN && j.expires-now<=900)messages.add(id+" needs a driver within 15 minutes");
        });
        s.requests.forEach((id,r)->{
            if(r.deadline<=now && r.delivered<r.required)messages.add(id+" is past its delivery deadline");
        });
        if(s.forecast.cold(now)>=10)messages.add("Cold forecast · review high-exposure requests");
        return messages;
    }
    public void tick(long now){
        var service=new Actor("scheduler",Role.COORDINATOR);
        var snapshot=store.read();
        snapshot.assignments.forEach((id,j)->{
            if(j.status==Status.OPEN && j.expires<=now){
                try {execute(service,"expiry__"+id,new Command("expire",id,"","",0));}
                catch(Failure e){if(e.code!=409)throw e;}
            }
        });
        if(now-snapshot.forecast.attempted()>=3600)refresh(now);
        System.out.println("Open operational alerts: "+alerts(store.read(),now).size());
    }
    public void refresh(long now){
        Weather current=store.read().forecast;
        if(now-current.attempted()<300)return;
        Weather result=current.refresh(now);
        for(int attempt=0;attempt<6;attempt++){
            State s=store.read();
            if(s.forecast.attempted()>=now)return;
            var events=new ArrayList<>(s.audit);
            events.add(new Event(s.revision+1,Instant.now().toString(),"scheduler","weather",
                result.updated()==now?"Delhi":"Forecast unavailable",0));
            if(store.replace(s,new State(s.revision+1,s.inventory,s.requests,s.assignments,s.volunteers,
                List.copyOf(events),s.receipts,result)))return;
        }
        throw new Failure(409,"Busy. Try refreshing later");
    }

    public Receipt execute(Actor a, String key, Command c) {
        require(key != null && key.matches("[a-zA-Z0-9_-]{8,80}"), 400, "Invalid Idempotency-Key");
        String token = a.id + ":" + key;
        for (int attempt = 0; attempt < 12; attempt++) {
            State old = store.read();
            Receipt saved = old.receipts.get(token);
            if (saved != null) {
                require(saved.command.equals(c), 409, "Key already used for another operation");
                return saved;
            }
            State next = apply(old, a, token, c);
            if (store.replace(old, next)) return next.receipts.get(token);
        }
        throw new Failure(409, "Busy. Retry with the same key");
    }

    // Build an isolated candidate. No mutation becomes visible until the revision check succeeds.
    private State apply(State old, Actor a, String token, Command c) {
        long clock=now();
        require(Planner.zones.containsKey(c.centre),400,"Unknown service zone");
        if(c.action.equals("approve")){
            allow(a,Role.COORDINATOR);
            var preview=Planner.compare(old,clock);
            require(preview.token().equals(c.id),409,"Plan changed. Refresh before approving");
            var lines=preview.recommended().lines();
            require(!lines.isEmpty(),409,"No eligible requests");
            require(lines.size()<=20,409,"Reserve individual requests first to fit the 20-line batch limit");
            State next=old;
            for(var line:lines){
                var part=new Command("reserve",line.request(),"","",line.quantity(),line.centre(),2,24);
                next=apply(next,a,token,part);
            }
            var done=new HashMap<>(next.receipts);
            done.put(token,new Receipt(c,"Plan · "+lines.size()+" assignments",next.revision));
            return new State(next.revision,next.inventory,next.requests,next.assignments,next.volunteers,
                next.audit,Map.copyOf(done),next.forecast);
        }
        var stock = new TreeMap<>(old.inventory);
        var needs = new TreeMap<>(old.requests);
        var jobs = new TreeMap<>(old.assignments);
        var people = new TreeMap<>(old.volunteers);
        var audit = new ArrayList<>(old.audit);
        var receipts = new HashMap<>(old.receipts);
        long rev = old.revision + 1;
        String id = c.id;
        int n = c.quantity;
        if (Set.of("receive","request","reserve","register","resize").contains(c.action))
            require(n > 0 && n <= 10000, 400, "Quantity must be 1–10000");
        if (c.action.equals("receive") || c.action.equals("request"))
            require(Set.of("blanket","jacket").contains(c.item), 400, "Choose blanket or jacket");
        switch (c.action) {
            case "receive" -> {
                allow(a, Role.COORDINATOR);
                id = Planner.key(c.centre,c.item);
                var s = stock.getOrDefault(id, new Stock(0,0,0,0,0));
                require(s.received <= Integer.MAX_VALUE - n, 409, "Inventory limit");
                stock.put(id, new Stock(s.received+n, s.available+n, s.reserved, s.transit, s.delivered));
            }
            case "register" -> {
                allow(a, Role.VOLUNTEER);
                id = a.id;
                require(n>=assigned(jobs,id),409,"Capacity cannot be below your current load. Complete or release a delivery first.");
                people.put(id,n);
            }
            case "request" -> {
                allow(a, Role.SHELTER, Role.COORDINATOR);
                require(c.shelter != null && !c.shelter.isBlank() && c.shelter.length() <= 80,400,"Shelter name required");
                require(c.risk>=1 && c.risk<=3 && c.hours>=1 && c.hours<=72,400,"Choose risk 1–3 and hours 1–72");
                id = "R"+rev;
                needs.put(id,new Need(a.id,c.shelter.strip(),c.item,n,0,0,c.centre,c.risk,clock+3600L*c.hours));
            }
            case "resize" -> {
                Need r = find(needs,id);
                require(a.role == Role.COORDINATOR || (a.role == Role.SHELTER && a.id.equals(r.owner)),403,"Wrong owner");
                require(n >= r.committed+r.delivered,409,"Cancel excess reservations first. Reconcile goods in transit");
                needs.put(id,new Need(r.owner,r.shelter,r.item,n,r.committed,r.delivered,r.zone,r.risk,r.deadline));
            }
            case "reserve" -> {
                allow(a, Role.COORDINATOR);
                Need r = find(needs,id);
                String slot=Planner.key(c.centre,r.item);
                Stock s = find(stock,slot);
                require(n <= r.required-r.committed-r.delivered && n <= s.available,409,"Stock or outstanding demand changed");
                stock.put(slot,new Stock(s.received,s.available-n,s.reserved+n,s.transit,s.delivered));
                needs.put(id,new Need(r.owner,r.shelter,r.item,r.required,r.committed+n,r.delivered,r.zone,r.risk,r.deadline));
                jobs.put("A"+rev,new Job(id,n,Status.OPEN,"",c.centre,clock+3600));
                id = "A"+rev;
            }
            case "claim","pickup","deliver","cancel","expire","reopen","return","partial" -> {
                Job j = find(jobs,id);
                Need r = find(needs,j.request);
                String slot=Planner.key(j.centre,r.item);
                Stock s = find(stock,slot);
                n = j.quantity;
                String driver = j.driver;
                Status status;
                if (c.action.equals("claim")) {
                    allow(a,Role.VOLUNTEER);
                    require(j.status == Status.OPEN && clock<j.expires,409,"Assignment unavailable");
                    int limit = people.getOrDefault(a.id,0);
                    long busy = assigned(jobs,a.id);
                    require(limit >= busy+n,409,"Register or free up carrying capacity");
                    driver = a.id;
                    status = Status.CLAIMED;
                } else if (c.action.equals("partial")) {
                    allow(a,Role.VOLUNTEER);
                    require(driver.equals(a.id),403,"Wrong volunteer");
                    require(j.status==Status.IN_TRANSIT,409,"Pickup required");
                    int delivered=c.quantity;
                    require(delivered>0 && delivered<n,400,"Partial quantity must be positive and below remaining load");
                    stock.put(slot,new Stock(s.received,s.available,s.reserved,s.transit-delivered,s.delivered+delivered));
                    needs.put(j.request,new Need(r.owner,r.shelter,r.item,r.required,r.committed-delivered,r.delivered+delivered,r.zone,r.risk,r.deadline));
                    jobs.put("A"+rev,new Job(j.request,delivered,Status.DELIVERED,driver,j.centre,j.expires));
                    jobs.put(id,new Job(j.request,n-delivered,Status.IN_TRANSIT,driver,j.centre,j.expires));
                    audit.add(new Event(rev,Instant.now().toString(),a.id,c.action,id,delivered));
                    receipts.put(token,new Receipt(c,id,rev));
                    return new State(rev,Map.copyOf(stock),Map.copyOf(needs),Map.copyOf(jobs),Map.copyOf(people),List.copyOf(audit),Map.copyOf(receipts),old.forecast);
                } else if (c.action.equals("return")) {
                    allow(a,Role.COORDINATOR);
                    require(j.status==Status.IN_TRANSIT,409,"Only dispatched stock can be reconciled as returned");
                    stock.put(slot,new Stock(s.received,s.available+n,s.reserved,s.transit-n,s.delivered));
                    needs.put(j.request,new Need(r.owner,r.shelter,r.item,r.required,r.committed-n,r.delivered,r.zone,r.risk,r.deadline));
                    status=Status.CANCELLED;
                } else if (c.action.equals("reopen")) {
                    allow(a,Role.COORDINATOR);
                    require(j.status==Status.CLAIMED,409,"Only an uncollected claimed assignment can be reopened");
                    driver="";
                    status=Status.OPEN;
                } else if (c.action.equals("cancel") || c.action.equals("expire")) {
                    if(c.action.equals("expire"))require(a.id.equals("scheduler") && j.status==Status.OPEN && clock>=j.expires,409,"No longer expirable");
                    require(a.role == Role.COORDINATOR || (a.role == Role.VOLUNTEER && driver.equals(a.id)),403,"Wrong owner");
                    require(j.status == Status.OPEN || j.status == Status.CLAIMED,409,"Cannot release dispatched or closed stock");
                    stock.put(slot,new Stock(s.received,s.available+n,s.reserved-n,s.transit,s.delivered));
                    needs.put(j.request,new Need(r.owner,r.shelter,r.item,r.required,r.committed-n,r.delivered,r.zone,r.risk,r.deadline));
                    status = Status.CANCELLED;
                } else {
                    allow(a,Role.VOLUNTEER);
                    require(driver.equals(a.id),403,"Wrong volunteer");
                    if (c.action.equals("pickup")) {
                        require(j.status == Status.CLAIMED,409,"Claim required");
                        stock.put(slot,new Stock(s.received,s.available,s.reserved-n,s.transit+n,s.delivered));
                        status = Status.IN_TRANSIT;
                    } else {
                        require(j.status == Status.IN_TRANSIT,409,"Pickup required");
                        stock.put(slot,new Stock(s.received,s.available,s.reserved,s.transit-n,s.delivered+n));
                        needs.put(j.request,new Need(r.owner,r.shelter,r.item,r.required,r.committed-n,r.delivered+n,r.zone,r.risk,r.deadline));
                        status = Status.DELIVERED;
                    }
                }
                jobs.put(id,new Job(j.request,n,status,driver,j.centre,c.action.equals("reopen")?clock+3600:j.expires));
            }
            default -> throw new Failure(404,"Unknown operation");
        }
        audit.add(new Event(rev, Instant.now().toString(),a.id,c.action,id,n));
        receipts.put(token,new Receipt(c,id,rev));
        return new State(rev,Map.copyOf(stock),Map.copyOf(needs),Map.copyOf(jobs),Map.copyOf(people),
            List.copyOf(audit),Map.copyOf(receipts),old.forecast);
    }
}
