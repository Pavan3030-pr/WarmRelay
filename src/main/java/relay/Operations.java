package relay;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

public final class Operations {
    public enum Role { COORDINATOR, SHELTER, VOLUNTEER }
    public record Actor(String id, Role role) {}
    public enum Status { OPEN, CLAIMED, IN_TRANSIT, DELIVERED, CANCELLED }
    public record Stock(int received, int available, int reserved, int transit, int delivered) {}
    public record Need(String owner, String shelter, String item, int required, int committed, int delivered) {}
    public record Job(String request, int quantity, Status status, String driver) {}
    public record Event(long revision, String time, String actor, String action, String id, int quantity) {}
    public record Command(String action, String id, String item, String shelter, int quantity) {}
    public record Receipt(Command command, String id, long revision) {}
    public record State(long revision, Map<String,Stock> inventory, Map<String,Need> requests,
                        Map<String,Job> assignments, Map<String,Integer> volunteers,
                        List<Event> audit, Map<String,Receipt> receipts) {
        public static State empty() {
            return new State(0, Map.of(), Map.of(), Map.of(), Map.of(), List.of(), Map.of());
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
                id = c.item;
                var s = stock.getOrDefault(id, new Stock(0,0,0,0,0));
                require(s.received <= Integer.MAX_VALUE - n, 409, "Inventory limit");
                stock.put(id, new Stock(s.received+n, s.available+n, s.reserved, s.transit, s.delivered));
            }
            case "register" -> {
                allow(a, Role.VOLUNTEER);
                id = a.id;
                require(!people.containsKey(id), 409, "Already registered");
                people.put(id,n);
            }
            case "request" -> {
                allow(a, Role.SHELTER, Role.COORDINATOR);
                require(c.shelter != null && !c.shelter.isBlank() && c.shelter.length() <= 80,400,"Shelter name required");
                id = "R"+rev;
                needs.put(id,new Need(a.id,c.shelter.strip(),c.item,n,0,0));
            }
            case "resize" -> {
                Need r = find(needs,id);
                require(a.role == Role.COORDINATOR || (a.role == Role.SHELTER && a.id.equals(r.owner)),403,"Wrong owner");
                require(n >= r.committed+r.delivered,409,"Cancel excess reservations first. Reconcile goods in transit");
                needs.put(id,new Need(r.owner,r.shelter,r.item,n,r.committed,r.delivered));
            }
            case "reserve" -> {
                allow(a, Role.COORDINATOR);
                Need r = find(needs,id);
                Stock s = find(stock,r.item);
                require(n <= r.required-r.committed-r.delivered && n <= s.available,409,"Stock or outstanding demand changed");
                stock.put(r.item,new Stock(s.received,s.available-n,s.reserved+n,s.transit,s.delivered));
                needs.put(id,new Need(r.owner,r.shelter,r.item,r.required,r.committed+n,r.delivered));
                jobs.put("A"+rev,new Job(id,n,Status.OPEN,""));
                id = "A"+rev;
            }
            case "claim","pickup","deliver","cancel" -> {
                Job j = find(jobs,id);
                Need r = find(needs,j.request);
                Stock s = find(stock,r.item);
                n = j.quantity;
                String driver = j.driver;
                Status status;
                if (c.action.equals("claim")) {
                    allow(a,Role.VOLUNTEER);
                    require(j.status == Status.OPEN,409,"Assignment unavailable");
                    int limit = people.getOrDefault(a.id,0);
                    long busy = jobs.values().stream().filter(x -> a.id.equals(x.driver)
                        && (x.status == Status.CLAIMED || x.status == Status.IN_TRANSIT)).mapToLong(Job::quantity).sum();
                    require(limit >= busy+n,409,"Register or free up carrying capacity");
                    driver = a.id;
                    status = Status.CLAIMED;
                } else if (c.action.equals("cancel")) {
                    require(a.role == Role.COORDINATOR || (a.role == Role.VOLUNTEER && driver.equals(a.id)),403,"Wrong owner");
                    require(j.status == Status.OPEN || j.status == Status.CLAIMED,409,"Cannot release dispatched or closed stock");
                    stock.put(r.item,new Stock(s.received,s.available+n,s.reserved-n,s.transit,s.delivered));
                    needs.put(j.request,new Need(r.owner,r.shelter,r.item,r.required,r.committed-n,r.delivered));
                    status = Status.CANCELLED;
                } else {
                    allow(a,Role.VOLUNTEER);
                    require(driver.equals(a.id),403,"Wrong volunteer");
                    if (c.action.equals("pickup")) {
                        require(j.status == Status.CLAIMED,409,"Claim required");
                        stock.put(r.item,new Stock(s.received,s.available,s.reserved-n,s.transit+n,s.delivered));
                        status = Status.IN_TRANSIT;
                    } else {
                        require(j.status == Status.IN_TRANSIT,409,"Pickup required");
                        stock.put(r.item,new Stock(s.received,s.available,s.reserved,s.transit-n,s.delivered+n));
                        needs.put(j.request,new Need(r.owner,r.shelter,r.item,r.required,r.committed-n,r.delivered+n));
                        status = Status.DELIVERED;
                    }
                }
                jobs.put(id,new Job(j.request,n,status,driver));
            }
            default -> throw new Failure(404,"Unknown operation");
        }
        audit.add(new Event(rev, Instant.now().toString(),a.id,c.action,id,n));
        receipts.put(token,new Receipt(c,id,rev));
        return new State(rev,Map.copyOf(stock),Map.copyOf(needs),Map.copyOf(jobs),Map.copyOf(people),
            List.copyOf(audit),Map.copyOf(receipts));
    }
}
