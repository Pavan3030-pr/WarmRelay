export default {
  testMatch:'dispatch.spec.js',
  use:{channel:'chrome',baseURL:'http://127.0.0.1:5173'},
  webServer:[
    {command:'WEATHER_TIMER=off java -cp ../target/check relay.Local',url:'http://127.0.0.1:8787/api/v1/health'},
    {command:'npm run dev',url:'http://127.0.0.1:5173'}
  ]
}
