package relay;

import com.sun.net.httpserver.HttpServer;
import java.net.*;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;
import static java.nio.charset.StandardCharsets.UTF_8;
import static relay.Operations.*;

// Loopback-only training server. Never package the demo identity selector as a Lambda handler.
public final class Local {
    private static String quote(String s) {
        var out=new StringBuilder("\"");
        s.chars().forEach(c->{
            if (c<32 || c=='"' || c==92) out.append(String.format("\\u%04x",c));
            else out.append((char)c);
        });
        return out.append('"').toString();
    }
    static String json(Object v) {
        if (v instanceof Number) return v.toString();
        if (v instanceof Map<?,?> m) return m.entrySet().stream()
            .map(e->quote(e.getKey().toString())+":"+json(e.getValue())).collect(Collectors.joining(",","{","}"));
        if (v instanceof List<?> l) return l.stream().map(Local::json).collect(Collectors.joining(",","[","]"));
        if (v instanceof Record r) {
            var m=new LinkedHashMap<String,Object>();
            for(var f:r.getClass().getRecordComponents()) {
                try { m.put(f.getName(),f.getAccessor().invoke(r)); }
                catch(ReflectiveOperationException e) { throw new IllegalStateException(e); }
            }
            return json(m);
        }
        return quote(v.toString());
    }
    public static void main(String[] args) throws Exception {
        var store=new Memory();
        var api=new Api(store);
        if(!"off".equals(System.getenv("WEATHER_TIMER"))) Executors.newSingleThreadScheduledExecutor().scheduleWithFixedDelay(()->{
            try{new Operations(store).tick(Operations.now());}
            catch(RuntimeException e){System.err.println("Maintenance will retry");}
        },0,60,java.util.concurrent.TimeUnit.SECONDS);
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",8787),0);
        server.createContext("/api/v1/", x->{
            try(x) {
                var h=x.getRequestHeaders();
                String identity=h.getFirst("X-Demo-Role");
                Actor actor=switch(identity==null?"":identity) {
                    case "COORDINATOR" -> new Actor("desk",Role.COORDINATOR);
                    case "SHELTER" -> new Actor("north",Role.SHELTER);
                    case "VOLUNTEER" -> new Actor("driver",Role.VOLUNTEER);
                    default -> null;
                };
                var response=api.handle(actor,x.getRequestMethod(),x.getRequestURI().getPath(),
                    new String(x.getRequestBody().readNBytes(2049),UTF_8),h.getFirst("Idempotency-Key"));
                byte[] bytes=json(response.body()).getBytes(UTF_8);
                x.getResponseHeaders().set("Content-Type","application/json");
                x.getResponseHeaders().set("Cache-Control","no-store");
                x.sendResponseHeaders(response.status(),bytes.length);
                x.getResponseBody().write(bytes);
            }
        });
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.start();
        System.out.println("Demo API listening at http://127.0.0.1:8787");
    }
}
