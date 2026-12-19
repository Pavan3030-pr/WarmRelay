package relay;
import java.util.*;
import static relay.Operations.*;
/** Randomised model check: after every operation, stock, demand and capacity invariants must hold. */
public final class FuzzChecks {
  public static void main(String[] a){
    long bad=0, ops=0, ok=0; var rnd=new Random(2026);
    String[] zones={"central","north","east","west","south","southwest"};
    for(int sc=0;sc<1000;sc++){
      var store=new Memory(); var o=new Operations(store);
      var desk=new Actor("desk",Role.COORDINATOR);
      var shelters=List.of(new Actor("s1",Role.SHELTER),new Actor("s2",Role.SHELTER));
      var vols=List.of(new Actor("v1",Role.VOLUNTEER),new Actor("v2",Role.VOLUNTEER),new Actor("v3",Role.VOLUNTEER));
      int k=0;
      for(int i=0;i<60;i++){
        State s=store.read();
        List<String> reqs=new ArrayList<>(s.requests().keySet()), jobs=new ArrayList<>(s.assignments().keySet());
        Actor act; Command c; int r=rnd.nextInt(10);
        String z=zones[rnd.nextInt(6)], item=rnd.nextBoolean()?"blanket":"jacket";
        int q=1+rnd.nextInt(25);
        String rid=reqs.isEmpty()?"R1":reqs.get(rnd.nextInt(reqs.size()));
        String jid=jobs.isEmpty()?"A1":jobs.get(rnd.nextInt(jobs.size()));
        Actor v=vols.get(rnd.nextInt(3));
        switch(r){
          case 0,1 -> {act=desk;c=new Command("receive","",item,"",q,z,2,24);}
          case 2,3 -> {act=shelters.get(rnd.nextInt(2));c=new Command("request","",item,"Sh"+i,q,z,1+rnd.nextInt(3),1+rnd.nextInt(72));}
          case 4 -> {act=desk;c=new Command("reserve",rid,"","",q,z,2,24);}
          case 5 -> {act=v;c=new Command("register","","","",1+rnd.nextInt(40),"central",2,24);}
          case 6 -> {act=v;c=new Command("claim",jid,"","",0,"central",2,24);}
          case 7 -> {act=v;c=new Command(rnd.nextBoolean()?"pickup":"deliver",jid,"","",0,"central",2,24);}
          case 8 -> {act=rnd.nextBoolean()?desk:v;c=new Command("cancel",jid,"","",0,"central",2,24);}
          default -> {act=rnd.nextBoolean()?desk:shelters.get(rnd.nextInt(2));c=new Command("resize",rid,"","",q,"central",2,24);}
        }
        ops++;
        try{o.execute(act,"key"+sc+"_"+(k++)+"xxxx",c);ok++;}catch(Failure e){}catch(RuntimeException e){bad++;System.out.println("UNEXPECTED "+e+" on "+c);}
        State n=store.read();
        for(var e:n.inventory().entrySet()){var st=e.getValue();
          if(st.received()!=st.available()+st.reserved()+st.transit()+st.delivered()||st.available()<0||st.reserved()<0||st.transit()<0){bad++;System.out.println("STOCK "+e);}}
        for(var e:n.requests().entrySet()){var rq=e.getValue();
          long live=n.assignments().values().stream().filter(j->j.request().equals(e.getKey())&&(j.status()==Status.OPEN||j.status()==Status.CLAIMED||j.status()==Status.IN_TRANSIT)).mapToLong(Job::quantity).sum();
          long done=n.assignments().values().stream().filter(j->j.request().equals(e.getKey())&&j.status()==Status.DELIVERED).mapToLong(Job::quantity).sum();
          if(rq.committed()!=live||rq.delivered()!=done||rq.committed()+rq.delivered()>rq.required()){bad++;System.out.println("REQ "+e+" live="+live+" done="+done);}}
        for(var v2:vols){long load=n.assignments().values().stream().filter(j->v2.id().equals(j.driver())&&(j.status()==Status.CLAIMED||j.status()==Status.IN_TRANSIT)).mapToLong(Job::quantity).sum();
          if(load>n.volunteers().getOrDefault(v2.id(),0)){bad++;System.out.println("CAP "+v2.id()+" load "+load);}}
      }
    }
    if(bad!=0)throw new AssertionError(bad+" invariant violations");
    System.out.println("PASS: "+ops+" random operations ("+ok+" accepted) kept stock, demand and capacity invariants");
  }
}
