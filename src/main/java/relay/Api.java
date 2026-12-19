package relay;

import java.util.*;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import static relay.Operations.*;

public final class Api {
    private final Store store;
    public Api(Store store) { this.store=store; }
    public record Response(int status,Object body) {}

    public static Actor authenticate(Map<String,String> claims) {
        if (claims == null || !"access".equals(claims.get("token_use"))
            || claims.getOrDefault("sub","").isBlank()) throw new Failure(401,"Access token required");
        String groups=claims.getOrDefault("cognito:groups","").trim();
        for (Role role:Role.values()) {
            if (groups.equals(role.name()) || groups.equals("["+role+"]"))
                return new Actor(claims.get("sub"),role);
        }
        throw new Failure(403,"Exactly one authorized group is required");
    }

    private Map<String,Object> dashboard(Actor actor) {
        State state=store.read();
        var data=new LinkedHashMap<String,Object>();
        data.put("zones",Planner.zones);
        data.put("revision",state.revision());
        data.put("actor",actor);
        if (actor.role()==Role.COORDINATOR) {
            long now=Operations.now();
            data.put("plans",Planner.compare(state,now));
            data.put("forecast",state.forecast());
            data.put("alerts",Operations.alerts(state,now));
            data.put("inventory",state.inventory());
            data.put("audit",state.audit());
            data.put("volunteers",state.volunteers());
        }
        var jobs=new TreeMap<String,Job>();
        var needs=new TreeMap<String,Need>();
        state.assignments().forEach((id,j)->{
            if (actor.role()==Role.COORDINATOR || (actor.role()==Role.VOLUNTEER &&
                (j.status()==Status.OPEN || j.driver().equals(actor.id())))) jobs.put(id,j);
        });
        state.requests().forEach((id,r)->{
            if (actor.role()==Role.COORDINATOR || (actor.role()==Role.SHELTER && r.owner().equals(actor.id()))
                || jobs.values().stream().anyMatch(j->j.request().equals(id)))
                needs.put(id,actor.role()==Role.VOLUNTEER ? new Need("",r.shelter(),r.item(),r.required(),r.committed(),r.delivered(),r.zone(),r.risk(),r.deadline()) : r);
        });
        data.put("assignments",jobs);
        data.put("requests",needs);
        data.put("capacity",state.volunteers().getOrDefault(actor.id(),0));
        return data;
    }

    private static String decode(String s) {
        return URLDecoder.decode(s,StandardCharsets.UTF_8);
    }
    private static Command parse(String action,String body) {
        require(body.length()<=2048,413,"Body too large");
        Map<String,String> fields=new HashMap<>();
        if (!body.isBlank()) for(String pair:body.split("&")) {
            String[] parts=pair.split("=",2);
            require(parts.length==2,400,"Expected form fields");
            String key=decode(parts[0]);
            require(Set.of("id","item","shelter","quantity","centre","risk","hours").contains(key)
                && fields.put(key,decode(parts[1]))==null,400,"Unknown or duplicate field");
        }
        String id=fields.getOrDefault("id","");
        if (Set.of("claim","cancel","pickup","deliver","resize","reserve","reopen","return","partial").contains(action))
            require(id.matches("[RA][1-9][0-9]{0,15}"),400,"Invalid record ID");
        return new Command(action,id,fields.getOrDefault("item",""),fields.getOrDefault("shelter",""),
            Integer.parseInt(fields.getOrDefault("quantity","0")),fields.getOrDefault("centre","central"),
            Integer.parseInt(fields.getOrDefault("risk","2")),Integer.parseInt(fields.getOrDefault("hours","24")));
    }

    public Response handle(Actor actor,String method,String path,String body,String key) {
        try {
            if (method.equals("GET") && path.equals("/api/v1/health")) return new Response(200,Map.of("status","up"));
            require(actor!=null,401,"Login required");
            if (method.equals("GET") && path.equals("/api/v1/dashboard")) return new Response(200,dashboard(actor));
            if (method.equals("POST") && path.matches("/api/v1/[a-z]+")) {
                if(path.equals("/api/v1/weather")){
                    require(actor.role()==Role.COORDINATOR,403,"Coordinator only");
                    new Operations(store).refresh(Operations.now());
                    return new Response(200,Map.of("id","Forecast checked","revision",store.read().revision()));
                }
                require(!path.endsWith("/expire"),403,"Scheduled action only");
                var cmd=parse(path.substring("/api/v1/".length()),body);
                return new Response(200,new Operations(store).execute(actor,key,cmd));
            }
            throw new Failure(404,"Route not found");
        } catch (Failure e) {
            return new Response(e.code,Map.of("error",e.getMessage()));
        } catch (IllegalArgumentException e) {
            return new Response(400,Map.of("error","Invalid form or quantity"));
        }
    }
}
