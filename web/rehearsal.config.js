export default {
  testMatch:'rehearsal.spec.js',timeout:150000,expect:{timeout:20000},
  use:{channel:'chrome',baseURL:process.env.LIVE==='yes'?'https://warmrelay.onrender.com':'http://127.0.0.1:8080'}
}
