import {useEffect,useState,useRef,FormEvent,ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {Amplify} from 'aws-amplify'
import {signIn,signOut,fetchAuthSession,confirmSignIn} from 'aws-amplify/auth'
import './style.css'

const local=import.meta.env.DEV && !import.meta.env.VITE_POOL_ID
const pool=import.meta.env.VITE_POOL_ID, client=import.meta.env.VITE_CLIENT_ID
if(pool && client) Amplify.configure({Auth:{Cognito:{userPoolId:pool,userPoolClientId:client}}})

type Stock={available:number,reserved:number,transit:number,delivered:number}
type Zone={name:string,lat:number,lon:number}
type Line={request:string,centre:string,quantity:number,score:number,distance:number}
type Plan={strategy:string,lines:Line[],supplied:number,urgentUnits:number,reached:number,km:number}
type Need={zone:string,risk:number,deadline:number,shelter:string,item:string,required:number,committed:number,delivered:number}
type Job={centre:string,expires:number,request:string,quantity:number,status:string,driver:string}
type Board={revision:number,zones:Record<string,Zone>,alerts?:string[],forecast?:{lows:number[],updated:number,attempted:number},
  plans?:{token:string,recommended:Plan,first:Plan,largest:Plan},actor:{id:string,role:string},capacity:number,inventory?:Record<string,Stock>,
  requests:Record<string,Need>,assignments:Record<string,Job>,
  audit?:{revision:number,time:string,actor:string,action:string,quantity:number,id:string}[]}

function Brand(){
  return <strong><svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32">
    <path d="M3 6l8 20 5-12 5 12 8-20" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round"/>
    <circle cx="16" cy="6" r="3" fill="#b9552a"/></svg>WarmRelay</strong>
}

function App(){
  const [enter,setEnter]=useState(location.hash==='#desk')
  useEffect(()=>{window.onhashchange=()=>setEnter(location.hash==='#desk');return ()=>{window.onhashchange=null}},[])
  const [role,setRole]=useState(local?'COORDINATOR':'')
  const [challenge,setChallenge]=useState(false)
  const [error,setError]=useState('')
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const input=new FormData(e.currentTarget)
    const password=String(input.get('password'))
    try {
      const result=challenge ? await confirmSignIn({challengeResponse:password})
        : await signIn({username:String(input.get('email')),password})
      if(result.isSignedIn) { setRole('member'); setError(''); setChallenge(false) }
      else if(result.nextStep.signInStep==='CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') setChallenge(true)
      else setError('Additional sign-in verification required. Contact the desk.')
    } catch {setError('Sign-in failed. Check your credentials or contact the desk.')}
  }
  useEffect(()=>{if(!local && pool && client) fetchAuthSession().then(s=>{if(s.tokens)setRole('member')}).catch(()=>{})},[])
  if(!enter)return <Landing/>
  return <>
    <header><a href="#" aria-label="Home"><Brand/></a>{local?<label>Local demo <select aria-label="Demo role" value={role} onChange={e=>setRole(e.target.value)}>
      <option value="COORDINATOR">Coordinator</option><option value="SHELTER">Shelter</option><option value="VOLUNTEER">Volunteer</option>
    </select></label>:role && <button onClick={async()=>{await signOut();setRole('')}}>Sign out</button>}</header>
    {role?<Desk key={role} role={role}/>:<main><h1>Team sign-in</h1>
      {!pool||!client?<p>Connect a Cognito user pool to enable staff access.</p>:
      <form onSubmit={login}>{!challenge&&<input required type="email" placeholder="Email" aria-label="Email" name="email"/>}
        <input required key={String(challenge)} type="password" aria-label="Password" placeholder={challenge?'New password':'Password'} name="password"/>
        <button>{challenge?'Set password':'Sign in'}</button></form>}<p role="alert">{error}</p></main>}
  </>
}

function Desk({role}:{role:string}){
  const [data,setData]=useState<Board>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [offline,setOffline]=useState(false)
  const [notice,setNotice]=useState('')
  const [pane,setPane]=useState('Dispatch')
  const [centre,setCentre]=useState('central')
  const [filter,setFilter]=useState('')
  const [stamp,setStamp]=useState(0)
  const retry=useRef(new Map<string,string>())
  const lock=useRef(false)
  async function request(path:string,body?:URLSearchParams,key?:string){
    const headers:Record<string,string>={}
    if(local) headers['X-Demo-Role']=role
    else {
      const token=(await fetchAuthSession()).tokens?.accessToken
      if(!token) throw Error('Session expired. Sign in again.')
      headers.Authorization='Bearer '+token.toString()
    }
    if(key) headers['Idempotency-Key']=key
    const response=await fetch('/api/v1/'+path,{method:body?'POST':'GET',headers,body})
    const result=await response.json()
    if(!response.ok) throw Error(result.error||'Request failed. Refresh the workspace.')
    return result
  }
  async function load(action?:string,params?:Record<string,string>,formElement?:HTMLFormElement){
    if(lock.current) return
    lock.current=true;setBusy(true);setError('');setNotice('')
    try {
      if(action){
        const body=new URLSearchParams(params)
        const fingerprint=action+'?'+body.toString()
        const key=retry.current.get(fingerprint)??crypto.randomUUID()
        retry.current.set(fingerprint,key)
        const receipt=await request(action,body,key)
        retry.current.delete(fingerprint)
        if(action!=="resize") formElement?.reset()
        const messages:Record<string,string>={receive:'Stock received',request:'Request added',register:'Capacity registered',reserve:'Stock reserved',resize:'Request updated',approve:'Transfers approved',cancel:'Supplies released',claim:'Delivery claimed',pickup:'Pickup recorded',deliver:'Delivery confirmed',weather:'Forecast checked'}
        setNotice((messages[action]??'Saved')+' · '+receipt.id)
      }
      setData(await request('dashboard'));setOffline(false);setStamp(Date.now())
    } catch(e){setError(e instanceof Error?e.message:'Could not reach the desk. Please refresh.')}
    finally {lock.current=false;setBusy(false)}
  }
  useEffect(()=>{
    void load()
    const timer=setInterval(async()=>{
      if(lock.current || document.hidden)return
      try{
        const fresh:Board=await request('dashboard')
        if(!lock.current){setData(old=>old && old.revision>fresh.revision?old:fresh);setOffline(false);setStamp(Date.now())}
      }catch{setOffline(true)}
    },60000)
    return ()=>clearInterval(timer)
  },[])
  const admin=data?.actor.role==='COORDINATOR'
  const driver=data?.actor.role==='VOLUNTEER'
  const button=(action:string,id:string,label:string)=><button className={action==="cancel"?"release":""} key={action} disabled={busy} onClick={()=>{
    if(action!=='cancel'||window.confirm('Release '+id+' and return its supplies to available stock?')) void load(action,{id})
  }}>{label}</button>
  function form(action:string,label:string,children?:ReactNode,id='',max=10000,initial?:number){
    return <form className={action} onSubmit={e=>{
      e.preventDefault()
      const formElement=e.currentTarget
      const fields=Object.fromEntries(new FormData(formElement)) as Record<string,string>
      void load(action,{...fields,id},formElement)
    }}>{children}<label>{action==='register'?'Units you can carry':action==='resize'?'Total needed':'Quantity'}<input type="number" name="quantity" min="1" max={max} required defaultValue={initial} aria-label={label+' quantity '+id} placeholder="Qty"/></label>
      <button disabled={busy}>{label}</button></form>
  }
  const items=<label>Supply<select name="item" aria-label="Supply"><option value="blanket">Blankets</option><option value="jacket">Jackets</option></select></label>
  const zones=(label:string,options?:string[])=><label>{label}<select name="centre" aria-label={label}>{(options??Object.keys(data?.zones??{}).sort()).map(k=><option key={k} value={k}>{data?.zones[k].name}</option>)}</select></label>
  const entries=Object.entries(data?.requests??{}).sort(([a,x],[b,y])=>y.risk-x.risk||x.deadline-y.deadline||a.localeCompare(b))
  const jobs=Object.entries(data?.assignments??{}).sort(([a],[b])=>Number(b.slice(1))-Number(a.slice(1)))
  const remaining=(data?.capacity??0)-jobs.reduce((count,[,j])=>count+(['CLAIMED','IN_TRANSIT'].includes(j.status)?j.quantity:0),0)
  const matches=entries.filter(([,r])=>(r.shelter+' '+data?.zones[r.zone].name).toLowerCase().includes(filter.trim().toLowerCase()))
  const stock=(k:string,item:string)=>data?.inventory?.[k==='central'?item:k+'/'+item]
  const alerts=data?.alerts??[]
  const f=data?.forecast
  const plans=data?.plans
  const menu=admin?['Dispatch','Allocation','Network','Stock','Activity']:driver?['Deliveries']:['Requests']
  const title=!data?'Connecting to desk':driver?'Delivery board':admin?({Dispatch:'Operations desk',Stock:'Stock ledger',Network:'Shelter network',Allocation:'Allocation review',Activity:'Activity log'} as Record<string,string>)[pane]:'Shelter requests'
  const shortage=entries.reduce((n,[,r])=>n+gap(r),0)
  const show=(p:string)=>{setError('');setPane(p);setFilter('');setNotice('')}
  return <div className="shell">
    <nav aria-label="Workspace" hidden={!data}><small>WORKSPACE</small>{menu.map((p,i)=><button key={p} aria-pressed={p===pane||!admin} onClick={()=>show(admin?p:'Dispatch')}><span>0{i+1}</span>{p}</button>)}
      {admin && <div className="rail"><small>DELHI / IST</small><p>6 collection zones</p><p>Updated {time(stamp/1000)}</p></div>}
    </nav>
    <main>
      <small>DELHI &nbsp; / &nbsp; {data?.actor.role??'WORKSPACE'}</small>
      <div className="title"><h1>{title}</h1><button className="quiet" disabled={busy} onClick={()=>load()}>Refresh ↻</button></div>
      {offline&&<p role="alert">Updates paused. Showing data from {time(stamp/1000)} IST. Refresh to reconnect.</p>}{error&&<p role="alert">{error}</p>}<div role="status">{busy?'Updating…':notice}</div>
      {data&&<>
        {admin && alerts.length>0 && <details className="alerts"><summary>{alerts.length} operational {alerts.length===1?'alert':'alerts'} · {alerts[0]}</summary>
          {alerts.slice(1).map((x,i)=><p key={i}>{x}</p>)}<p>Updated with each refresh. Open deliveries expire after one hour.</p></details>}
        {pane==='Stock'&&<>
          <h2>Receive supplies</h2>{form('receive','Receive',<>{zones('Receiving centre')}{items}</>)}
          <h2>By collection centre</h2>
          {Object.keys(data.inventory??{}).length?<div className="scroll" tabIndex={0}><table><thead><tr>{['Centre','Item','Available','Reserved','In transit','Delivered'].map(x=><th key={x}>{x}</th>)}</tr></thead>
          <tbody>{Object.entries(data.inventory??{}).sort(([a],[b])=>a.localeCompare(b)).map(([id,s])=>{
            const [z,item]=id.includes('/')?id.split('/'):['central',id]
            return <tr key={id}><td>{data.zones[z].name}</td><td>{item}</td><td>{s.available}</td><td>{s.reserved}</td><td>{s.transit}</td><td>{s.delivered}</td></tr>
          })}</tbody></table></div>:<p>Enter a donation above to begin tracking supplies.</p>}
        </>}
        {pane==='Activity'&&<>{!data.audit?.length&&<p>No activity recorded.</p>}
          {data.audit?.slice().reverse().map(a=><article key={a.revision}><div><b>#{a.revision} · {a.action}</b> · {a.id} {a.quantity?'× '+a.quantity:''}<p>By {a.actor}</p></div><time>{date(a.time)}</time></article>)}</>}
        {pane==='Network'&&<Network data={data} centre={centre} select={setCentre}/>}
        {pane==='Allocation'&&plans&&f&&<>
          <section className="forecast"><div><small>DELHI · 3-DAY LOWS</small><h2>{f.lows.length?f.lows.map(v=>v+'°').join('  /  ')+' C':'Forecast unavailable'}</h2>
            <p>{f.updated?date(f.updated*1000)+' IST · ':''}{!f.updated||stamp/1000-f.updated>21600?'Weather excluded from scoring':f.attempted>f.updated?'Cached · latest update failed':'Included in priority'}</p>
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo · CC BY 4.0</a></div>
            <button className="quiet" disabled={busy||stamp/1000-f.attempted<300} onClick={()=>load('weather')}>{stamp/1000-f.attempted<300?'Checked recently':'Check forecast'}</button></section>
          <div className="title"><h2>Proposed transfers</h2>
          <button disabled={busy||!plans.recommended.lines.length||plans.recommended.lines.length>20} onClick={()=>load('approve',{id:plans.token})}>Approve {plans.recommended.supplied} units</button></div>
          <p>{shortage-plans.recommended.supplied} units would remain unmet. Only unreserved demand is considered.</p>
          {plans.recommended.lines.length>20&&<p>More than 20 transfers. Reserve some individually before approving.</p>}
          {!plans.recommended.lines.length&&<p>Record available supplies and matching requests to generate a plan.</p>}
          {plans.recommended.lines.map(l=>{
            const r=data.requests[l.request]
            return <article key={l.request+l.centre}><div><b>{data.zones[l.centre].name} → {r.shelter}</b>
              <p>{l.request} · {l.distance} km · {risk[r.risk]} exposure · due {time(r.deadline)} IST</p></div>
              <span className="tag">Priority {l.score}/100</span><b>{l.quantity} {r.item}{l.quantity===1?'':'s'}</b></article>
          })}
          <details><summary>How are transfers ranked?</summary><p>Up to 30 points each for exposure and unmet share, 25 for deadline and 15 for cold adjusted by exposure. When possible, a first pass shares up to half the pool equally, with at least one unit per request. Remaining stock goes to higher scores first, from the nearest available centre. These are planning assumptions.</p></details>
          <h2>Compare strategies</h2><p>Same stock and demand. High exposure counts units assigned to requests marked high. Distances sum straight-line zone estimates per transfer.</p>
          <div className="scroll" tabIndex={0}><table><thead><tr><th>Method</th><th>Units</th><th>High exposure</th><th>Requests served</th><th>km</th></tr></thead>
          <tbody>{[plans.recommended,plans.first,plans.largest].map(p=><tr key={p.strategy}><td>{p.strategy}</td><td>{p.supplied}</td><td>{p.urgentUnits}</td><td>{p.reached}</td><td>{p.km}</td></tr>)}</tbody></table></div>
        </>}
        {pane==='Dispatch'&&<>
          {admin&&<aside><div><b>{shortage}</b> units still needed</div>
            <div><b>{jobs.filter(([,j])=>j.status==='OPEN').length}</b> awaiting a volunteer</div>
            <button onClick={()=>show('Allocation')}>Review allocation →</button></aside>}
          {driver?(data.capacity?<aside><div><b>{remaining} of {data.capacity}</b> units free</div><span>{data.capacity-remaining} assigned</span></aside>:form('register','Register capacity')):<>
            <h2>New request</h2>
            {form('request','Add request',<><label>Shelter name<input name="shelter" aria-label="Shelter name" maxLength={80} placeholder="Enter name" required/></label>{zones('Shelter zone')}{items}
              <label>Exposure<select name="risk" defaultValue="2" aria-label="Exposure"><option value="1">Low exposure</option><option value="2">Medium exposure</option><option value="3">High exposure</option></select></label>
              <label>Deadline<select name="hours" defaultValue="24" aria-label="Deadline">{[3,6,12,24,48,72].map(h=><option key={h} value={h}>Within {h}h</option>)}</select></label></>)}
            <div className="title row"><h2>Demand by shelter</h2>{entries.length>0&&<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} aria-label="Find shelter" placeholder="Find shelter or zone"/>}</div>
            {!entries.length&&<p>Record a shelter’s needs above. Supplies are reserved only after approval.</p>}
            {entries.length>0&&!matches.length&&<p>No matching shelters. <button className="quiet" onClick={()=>setFilter('')}>Clear search</button></p>}
            {matches.map(([id,r])=>{
              const choices=Object.keys(data.zones).filter(k=>stock(k,r.item)?.available)
              return <article key={id}><div><b>{r.shelter}</b> · {id} · {data.zones[r.zone].name}
                <p>{r.required} {r.item}{r.required===1?'':'s'} · {gap(r)} outstanding · {r.committed} allocated · {r.delivered} delivered</p>
                <p>{risk[r.risk]} exposure · due {time(r.deadline)} IST</p>
                <div className="meter" aria-hidden="true"><i style={{width:100*r.delivered/r.required+'%'}}/><em style={{width:100*r.committed/r.required+'%'}}/></div></div>
                {admin?(gap(r)===0?<span className="tag">{r.committed?'Fully allocated':'Delivered'}</span>:choices.length?form('reserve','Reserve',<label>Source · available<select name="centre" aria-label={'Source '+id}>{choices.map(k=><option key={k} value={k}>{data.zones[k].name} · {stock(k,r.item)?.available}</option>)}</select></label>,id,gap(r)):'Awaiting stock'):form('resize','Update total',null,id,10000,r.required)}</article>
            })}
          </>}
          {(driver||admin)&&<><h2>Deliveries</h2>
            {!jobs.length&&<p>Reserved supplies will appear here for pickup.</p>}
            {jobs.map(([id,j])=>{
              const r=data.requests[j.request]
              return <article key={id}><div><b>{data.zones[j.centre].name} → {r.shelter}</b> · {id}<p>{j.quantity} {r.item}{j.quantity===1?'':'s'} · {data.zones[r.zone].name} · {j.request}</p>
              {j.status==='OPEN'&&<p>Claim by {time(j.expires)} IST</p>}</div>
              <span className={"tag "+j.status}>{{OPEN:'Awaiting volunteer',CLAIMED:'Ready for pickup',IN_TRANSIT:'In transit',DELIVERED:'Delivered',CANCELLED:'Released'}[j.status]}</span>
              <div className="actions">{driver&&j.status==='OPEN'&&data.capacity>0&&(stamp/1000>=j.expires?<p>Claim window closed</p>:remaining<j.quantity?<p>Needs {j.quantity} units of capacity · {remaining} free</p>:button('claim',id,'Claim'))}
              {driver&&j.status==='CLAIMED'&&button('pickup',id,'Pick up')}
              {driver&&j.status==='IN_TRANSIT'&&button('deliver',id,'Confirm delivery')}
              {(j.status==='CLAIMED'||(admin&&j.status==='OPEN'))&&button('cancel',id,'Release')}</div></article>
            })}</>}
        </>}
      </>}
    </main>
  </div>
}
const gap=(r:Need)=>r.required-r.committed-r.delivered
const risk=['','Low','Medium','High']
const date=(v:string|number)=>new Date(v).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'})
const time=(seconds:number)=>date(seconds*1000)

function Network({data,centre,select}:{data:Board,centre:string,select:(z:string)=>void}){
  const z=data.zones[centre]
  const at=(k:string)=>Object.entries(data.requests).filter(([,r])=>r.zone===k)
  return <>
    <p>Choose a Delhi zone to inspect its shelters. Positions represent area centres, not beneficiary addresses.</p>
    <section className="network">
      <div className="map" aria-label="Delhi service zones">
        <small>N ↑</small>
        {Object.entries(data.zones).map(([k,v])=><button key={k} data-zone={k} aria-pressed={centre===k}
          style={{left:(15+(v.lon-77.046)*255)+'%',top:(13+(28.67-v.lat)*495)+'%'}} onClick={()=>select(k)}>
            <b>{at(k).reduce((sum,[,r])=>sum+gap(r),0)}</b>{v.name}</button>)}
      </div>
      <div><small>UNMET UNITS BY ZONE</small><h2>{z.name}</h2>
        <a target="_blank" rel="noreferrer" href={'https://www.openstreetmap.org/#map=14/'+z.lat+'/'+z.lon}>Open street map ↗</a>
        {at(centre).map(([id,r])=><article key={id}><div><b>{r.shelter}</b><p>{gap(r)} outstanding · {r.item}</p></div></article>)}
        {!at(centre).length&&<p>No requests in this zone.</p>}
      </div>
    </section>
  </>
}

function Landing(){
  return <><header><Brand/><a className="enter" href="#desk">{local?'Open local demo':'Staff sign-in'} ↗</a></header>
    <main className="front">
      <div><small>DELHI / WINTER RELIEF</small><h1>From a shelf<br/>to a shelter.</h1>
      <p>Match donated blankets and jackets to shelter requests. Give each delivery one volunteer and follow it through pickup and arrival.</p>
      <a className="enter" href="#desk">Open dispatch desk →</a></div>
      <figure aria-label="Illustration of folded winter blankets ready for dispatch">
        <svg viewBox="0 0 420 390" aria-hidden="true">
          <circle cx="218" cy="196" r="181" fill="#e8d7bd"/>
          <ellipse cx="208" cy="323" rx="180" ry="22" fill="#413336" opacity=".13"/>
          {['#473852','#b95027','#ede3cf'].map((c,i)=><g key={c} transform={'translate('+(i%2?65:43)+' '+(250-i*79)+')'}>
            <path d="M32 0H278Q331 0 331 41T278 82H32Q0 82 0 41T32 0" fill={c} stroke="#413339" strokeWidth="2"/>
            <path d="M30 18H286Q310 18 310 40T286 63H31Q14 63 14 40T31 18" stroke="#2f2234" strokeOpacity=".5" fill="none" strokeWidth="2" strokeDasharray="4 4"/>
            <path d="M70 1V81M90 1V81" stroke={i===2?'#65455d':'#fff3dc'} strokeWidth="8"/>
            <path d="M165 0H226V82H165Z" fill="#f8efda" stroke="#503a35"/>
            <path d="M183 29l7 23 6-15 6 15 7-23" fill="none" stroke="#443452" strokeWidth="4"/>
          </g>)}
          <path d="M299 36v42m-18-32 36 22m-36 0 36-22M114 33v32M98 49h32" stroke="#71475b" strokeWidth="4"/>
        </svg>
        <figcaption>01 &nbsp; Receive &nbsp; / &nbsp; 02 &nbsp; Reserve &nbsp; / &nbsp; 03 &nbsp; Deliver</figcaption>
      </figure>
    </main></>
}
createRoot(document.getElementById('root')!).render(<App/>)
