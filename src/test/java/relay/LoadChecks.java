package relay;

import java.util.*;
import java.util.concurrent.*;
import static relay.Operations.*;

public class LoadChecks {
    public static void main(String[] args) throws Exception {
        var desk=new Demo.Desk();
        var coordinator=new Actor("desk",Role.COORDINATOR);
        var timings=new long[1000];
        var wall=System.nanoTime();
        try(var workers=Executors.newFixedThreadPool(12)){
            var jobs=new ArrayList<Future<?>>();
            for(int i=0;i<timings.length;i++){
                int index=i;
                jobs.add(workers.submit(()->{
                    long start=System.nanoTime();
                    Api.Response response;
                    synchronized(desk){
                        desk.sync();
                        response=desk.api.handle(coordinator,"GET","/api/v1/dashboard","","");
                    }
                    if(response.status()!=200||!Local.json(response.body()).contains("Night Haven"))throw new AssertionError();
                    timings[index]=System.nanoTime()-start;
                }));
            }
            for(var job:jobs)job.get(30,TimeUnit.SECONDS);
        }
        Arrays.sort(timings);
        System.out.printf(Locale.ROOT,"1000 dashboard reads with serialization / 12 workers / zero errors / p50 %.2f ms / p95 %.2f ms / %.1f reads per second%n",
            timings[499]/1e6,timings[949]/1e6,1e12/(System.nanoTime()-wall));
    }
}
