package relay;

import java.util.*;

/** Admission control for the public demo: one client must not be able to lock out the others. */
public final class DemoChecks {
    static void check(boolean ok,String message){ if(!ok) throw new AssertionError(message); }
    public static void main(String[] args){
        Demo.desks.clear();
        String honest=Demo.admit("203.0.113.7");
        check(honest!=null,"first visitor admitted");
        Demo.desks.get(honest).touched=true;

        var first=new ArrayList<String>();
        for(int i=0;i<500;i++){
            String key=Demo.admit("198.51.100.9");
            check(key!=null,"a flooding client is never refused, only recycled");
            first.add(key);
        }
        long flooder=Demo.desks.values().stream().filter(d->d.client.equals("198.51.100.9")).count();
        check(flooder<=Demo.PER_CLIENT,"per-client cap holds, found "+flooder);
        check(Demo.desks.containsKey(honest),"other visitors keep their desk during a flood");
        check(!Demo.desks.containsKey(first.get(0)),"the flooder's oldest desk was recycled");
        check(Demo.admit("192.0.2.44")!=null,"new visitors are still admitted during a flood");

        // Global ceiling: untouched desks are evicted first, touched ones are protected.
        Demo.desks.clear();
        for(int i=0;i<Demo.MAX_DESKS;i++){
            String key=Demo.admit("10.0."+(i/Demo.PER_CLIENT)+"."+(i%Demo.PER_CLIENT));
            if(i%2==0)Demo.desks.get(key).touched=true;
        }
        check(Demo.desks.size()==Demo.MAX_DESKS,"table is full");
        check(Demo.admit("172.16.0.1")!=null,"a full table makes room by evicting an untouched desk");
        check(Demo.desks.size()==Demo.MAX_DESKS,"size stays at the ceiling");
        Demo.desks.values().forEach(d->d.touched=true);
        check(Demo.admit("172.16.0.2")==null,"a table full of active desks refuses politely");

        // Unused desks expire quickly, used ones live for the idle window.
        Demo.desks.clear();
        String idle=Demo.admit("c1"), used=Demo.admit("c2");
        Demo.desks.get(used).touched=true;
        Demo.desks.get(idle).seen-=Demo.UNUSED_TTL+1;
        Demo.desks.get(used).seen-=Demo.UNUSED_TTL+1;
        Demo.admit("c3");
        check(!Demo.desks.containsKey(idle),"unused desk expired");
        check(Demo.desks.containsKey(used),"used desk survived");
        System.out.println("PASS: demo admission control (per-client cap, flood isolation, ceiling eviction, expiry)");
    }
}
