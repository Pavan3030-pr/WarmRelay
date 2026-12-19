package relay;

import com.sun.net.httpserver.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static relay.Operations.*;

/** Disposable rehearsal desks. Never connects to the operational table. */
public final class Demo {
    static final Map<String,Desk> desks=new ConcurrentHashMap<>();
    static volatile Weather forecast=Weather.empty();
    static final Semaphore slots=new Semaphore(32);
    static final boolean apiOnly="true".equals(System.getenv("API_ONLY"));
    static final Map<String,byte[]> files=new HashMap<>();
    static final class Desk {
        final Memory store=new Memory();
        final Api api=new Api(store);
        volatile long seen=now();
        volatile boolean touched;
        long windowStart=now();
        int requestsInWindow;
        boolean allow(long time){
            if(time-windowStart>=60){windowStart=time;requestsInWindow=0;}
            if(requestsInWindow>=120)return false;
            requestsInWindow++;
            return true;
        }
        volatile String client="";
        Desk(){
            var ops=new Operations(store);
            var desk=new Actor("desk",Role.COORDINATOR);
            ops.execute(desk,"seedStock1",new Command("receive","","blanket","",12,"central",2,24));
            ops.execute(desk,"seedStock2",new Command("receive","","blanket","",4,"north",2,24));
            var owner=new Actor("north",Role.SHELTER);
            ops.execute(owner,"seedNeed01",new Command("request","","blanket","River House",16,"east",1,24));
            ops.execute(owner,"seedNeed02",new Command("request","","blanket","Night Haven",12,"south",3,3));
            sync();
        }
        synchronized void sync(){
            State s=store.read();
            Weather w=forecast;
            if(!s.forecast().equals(w))
                store.replace(s,new State(s.revision()+1,s.inventory(),s.requests(),s.assignments(),s.volunteers(),s.audit(),s.receipts(),w));
            s=store.read();
            long time=now();
            for(var e:s.assignments().entrySet()){
                if(e.getValue().status()==Status.OPEN && e.getValue().expires()<=time)
                    new Operations(store).execute(new Actor("scheduler",Role.COORDINATOR),"expiry__"+e.getKey(),new Command("expire",e.getKey(),"","",0));
            }
        }
    }
    static final int PER_CLIENT=10, MAX_DESKS=180, UNUSED_TTL=120, IDLE_TTL=1800;
    /** Evicts only desks that are idle or belong to the same client, so one caller cannot lock out the rest. */
    static String admit(String client){
        synchronized(desks){
            long t=now();
            desks.values().removeIf(d->t-d.seen>IDLE_TTL||(!d.touched&&t-d.seen>UNUSED_TTL));
            var mine=desks.entrySet().stream().filter(e->e.getValue().client.equals(client))
                .sorted(Comparator.comparingLong(e->e.getValue().seen)).toList();
            for(int i=0;i<=mine.size()-PER_CLIENT;i++)desks.remove(mine.get(i).getKey());
            if(desks.size()>=MAX_DESKS){
                var spare=desks.entrySet().stream().filter(e->!e.getValue().touched)
                    .min(Comparator.comparingLong(e->e.getValue().seen));
                if(spare.isEmpty())return null;
                desks.remove(spare.get().getKey());
            }
            String key=UUID.randomUUID().toString();
            var desk=new Desk();
            desk.client=client;
            desks.put(key,desk);
            return key;
        }
    }
    static String client(HttpExchange x){
        // Forwarding headers are not authenticated by this server. Use the transport peer.
        // Behind a shared proxy this deliberately applies a shared admission quota.
        return x.getRemoteAddress().getAddress().getHostAddress();
    }
    static void write(HttpExchange x,int status,String type,byte[] bytes)throws Exception{
        x.getResponseHeaders().set("Content-Type",type);
        x.sendResponseHeaders(status,x.getRequestMethod().equals("HEAD")?-1:bytes.length);
        if(!x.getRequestMethod().equals("HEAD"))x.getResponseBody().write(bytes);
    }
    static void json(HttpExchange x,int status,Object obj)throws Exception{
        write(x,status,"application/json; charset=utf-8",Local.json(obj).getBytes(UTF_8));
    }
    static void fail(HttpExchange x,int status,String reason)throws Exception{
        json(x,status,Map.of("error",reason));
    }
    static void route(HttpExchange x)throws Exception{
        var h=x.getResponseHeaders();
        h.set("Cache-Control","no-store");
        h.set("X-Content-Type-Options","nosniff");
        h.set("Referrer-Policy","no-referrer");
        h.set("X-Frame-Options","DENY");
        h.set("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src https://www.openstreetmap.org; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'");
        String path=x.getRequestURI().getPath(), method=x.getRequestMethod();
        if(apiOnly&&!path.startsWith("/api/v1/")){
            if(path.equals("/")&&Set.of("GET","HEAD").contains(method)){
                h.set("Location","https://warmrelay.vercel.app/");
                x.sendResponseHeaders(302,-1);
            }else fail(x,404,"Route not found");
            return;
        }
        if(files.containsKey(path)&&Set.of("GET","HEAD").contains(method)){
            if(path.startsWith("/assets/"))h.set("Cache-Control","public,max-age=31536000,immutable");
            write(x,200,path.endsWith(".js")?"text/javascript":path.endsWith(".css")?"text/css":"text/html; charset=utf-8",files.get(path));return;
        }
        if(path.equals("/api/v1/health")){
            if(!method.equals("GET")){h.set("Allow","GET");fail(x,405,"Method not allowed");return;}
            json(x,200,Map.of("status","up","runtime",System.getProperty("java.runtime.name"),"vendor",System.getProperty("java.vendor")));return;
        }
        var request=x.getRequestHeaders();
        String site=request.getFirst("Sec-Fetch-Site");
        if(site!=null&&!site.equals("same-origin")){fail(x,403,"Use the demo page");return;}
        if(path.equals("/api/v1/session")&&method.equals("POST")&&"start".equals(request.getFirst("X-Rehearsal"))){
            String key=admit(client(x));
            if(key==null){fail(x,429,"All demo desks are busy. Try again later.");return;}
            json(x,201,Map.of("key",key));
            return;
        }
        String token=request.getFirst("X-Rehearsal");
        Desk d=token==null?null:desks.get(token);
        if(d==null||now()-d.seen>IDLE_TTL){fail(x,401,"Demo expired. Start a fresh demo.");return;}
        Actor actor=switch(Objects.toString(request.getFirst("X-Demo-Role"),"")){
            case "COORDINATOR" -> new Actor("desk",Role.COORDINATOR);
            case "SHELTER" -> new Actor("north",Role.SHELTER);
            case "VOLUNTEER" -> new Actor("driver",Role.VOLUNTEER);
            default -> null;
        };
        if(actor==null){fail(x,401,"Choose a demo role");return;}
        String length=request.getFirst("Content-Length");
        if(length!=null){
            try{if(Long.parseLong(length)>2048){fail(x,413,"Request too large");return;}}
            catch(NumberFormatException e){fail(x,400,"Invalid content length");return;}
        }
        byte[] body=x.getRequestBody().readNBytes(2049);
        if(body.length>2048){fail(x,413,"Request too large");return;}
        Api.Response response;
        synchronized(d){
            if(desks.get(token)!=d){fail(x,401,"Demo expired. Start a fresh demo.");return;}
            if(!d.allow(now())){h.set("Retry-After","60");fail(x,429,"Desk request limit reached. Try again shortly.");return;}
            d.seen=now();d.touched=true;
            if(method.equals("POST")&&path.equals("/api/v1/reset")){
                desks.remove(token);json(x,200,Map.of("reset",1));return;
            }
            if(path.equals("/api/v1/weather")){fail(x,403,"Shared forecast refreshes hourly");return;}
            if(method.equals("POST")&&d.store.read().revision()>=200){fail(x,409,"Demo limit reached. Start a fresh demo.");return;}
            d.sync();
            response=d.api.handle(actor,method,path,new String(body,UTF_8),request.getFirst("Idempotency-Key"));
        }
        json(x,response.status(),response.body());
    }
    public static void main(String[] args)throws Exception{
        if(!apiOnly){
            Path root=Path.of("web/dist");
            files.put("/",Files.readAllBytes(root.resolve("index.html")));
            try(var paths=Files.list(root.resolve("assets"))){
                for(Path p:paths.toList())if(p.toString().endsWith(".js")||p.toString().endsWith(".css"))
                    files.put("/assets/"+p.getFileName(),Files.readAllBytes(p));
            }
        }
        var scheduler=Executors.newScheduledThreadPool(2);
        scheduler.scheduleWithFixedDelay(()->desks.values().removeIf(d->now()-d.seen>IDLE_TTL||(!d.touched&&now()-d.seen>UNUSED_TTL)),1,1,TimeUnit.MINUTES);
        scheduler.scheduleWithFixedDelay(()->forecast=forecast.refresh(now()),0,1,TimeUnit.HOURS);
        var server=HttpServer.create(new InetSocketAddress("0.0.0.0",Integer.parseInt(System.getenv().getOrDefault("PORT","8080"))),64);
        server.createContext("/",x->{
            try(x){
                if(!slots.tryAcquire()){x.sendResponseHeaders(503,-1);return;}
                try{route(x);}finally{slots.release();}
            }catch(Exception e){System.err.println("Demo request interrupted: "+e.getClass().getSimpleName());}
        });
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.start();
    }
}
