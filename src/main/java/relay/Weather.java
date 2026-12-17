package relay;

import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.util.*;

public record Weather(long updated,long attempted,List<Double> lows) {
    public static Weather empty(){return new Weather(0,0,List.of());}
    public int cold(long now) {
        if(updated==0 || now-updated>21600 || lows.isEmpty())return 0;
        return (int)Math.min(15,Math.max(0,Math.round((12-Collections.min(lows))*1.5)));
    }
    static final String URL="https://api.open-meteo.com/v1/forecast?latitude=28.63&longitude=77.22&daily=temperature_2m_min&forecast_days=3&timezone=Asia%2FKolkata&format=csv";
    static Weather parse(String text,long now) {
        var values=new ArrayList<Double>();
        LocalDate day=Instant.ofEpochSecond(now).atZone(ZoneId.of("Asia/Kolkata")).toLocalDate();
        for(String line:text.lines().toList()){
            if(!line.startsWith(day+","))continue;
            double v=Double.parseDouble(line.split(",")[1]);
            if(!Double.isFinite(v)||v< -40||v>60)throw new IllegalArgumentException();
            values.add(v);day=day.plusDays(1);
        }
        if(values.size()!=3)throw new IllegalArgumentException("Incomplete forecast");
        return new Weather(now,now,List.copyOf(values));
    }
    Weather refresh(long now) {
        try(var client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build()){
            var result=client.send(HttpRequest.newBuilder(URI.create(URL)).timeout(Duration.ofSeconds(6)).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            if(result.statusCode()==200)return parse(result.body(),now);
        }catch(InterruptedException e){Thread.currentThread().interrupt();}
        catch(Exception ignored){ /* Stale data is labelled and ceases influencing priority after six hours. */ }
        return new Weather(updated,now,lows);
    }
    public static void main(String[] args) {
        Weather sample=empty().refresh(Instant.now().getEpochSecond());
        System.out.println("Open-Meteo smoke check: "+sample);
    }
}
