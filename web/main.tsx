import {useEffect,useState,useRef,FormEvent,ReactNode} from 'react'
import {createRoot} from 'react-dom/client'

import './style.css'
import './operations.css'

const hosted=import.meta.env.VITE_REHEARSAL==='true'&&!import.meta.env.VITE_POOL_ID
const local=hosted||(import.meta.env.DEV && !import.meta.env.VITE_POOL_ID)
let starting:Promise<string>|undefined
async function session():Promise<string>{
  const known=sessionStorage.getItem('desk')
  if(known)return known
  if(!starting)starting=fetch('/api/v1/session',{method:'POST',headers:{'X-Rehearsal':'start'},signal:AbortSignal.timeout(95000)})
    .then(async r=>{
      if(!r.ok)throw Error('Unable to open a demo desk. Please retry.')
      const key=(await r.json()).key
      sessionStorage.setItem('desk',key)
      return key
    }).finally(()=>{starting=undefined})
  return starting
}
const pool=import.meta.env.VITE_POOL_ID, client=import.meta.env.VITE_CLIENT_ID
const auth=async()=>{
  const {Amplify}=await import('aws-amplify')
  if(!Amplify.getConfig().Auth)Amplify.configure({Auth:{Cognito:{userPoolId:pool,userPoolClientId:client}}})
  return import('aws-amplify/auth')
}
const fetchAuthSession=async()=>(await auth()).fetchAuthSession()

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
      const {signIn,confirmSignIn}=await auth()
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
    <header><a href="#" aria-label="Home"><Brand/></a>{local?<label>{hosted?'Demo role':'Local demo'} <select aria-label="Demo role" value={role} onChange={e=>setRole(e.target.value)}>
      <option value="COORDINATOR">Coordinator</option><option value="SHELTER">Shelter</option><option value="VOLUNTEER">Volunteer</option>
    </select></label>:role && <button onClick={async()=>{await (await auth()).signOut();setRole('')}}>Sign out</button>}</header>
    {hosted&&<div className="training"><div><b>Practice desk · Sample data only</b><p>Review allocation, approve the transfers, then switch to Volunteer to deliver. Resets after 30 minutes of inactivity or a restart.</p></div>
      <button className="release" onClick={async()=>{
        if(!confirm('Discard this practice desk and restore the sample requests?'))return
        const key=sessionStorage.getItem('desk')
        if(key)await fetch('/api/v1/reset',{method:'POST',headers:{'X-Rehearsal':key,'X-Demo-Role':role},signal:AbortSignal.timeout(4000)}).catch(()=>{})
        sessionStorage.removeItem('desk');location.reload()
      }}>Reset demo</button></div>}
    {role?<Desk key={role} role={role} switchRole={next=>{setRole(next);window.scrollTo(0,0)}}/>:<main><h1>Team sign-in</h1>
      {!pool||!client?<p>Connect a Cognito user pool to enable staff access.</p>:
      <form onSubmit={login}>{!challenge&&<input required type="email" placeholder="Email" aria-label="Email" name="email"/>}
        <input required key={String(challenge)} type="password" aria-label="Password" placeholder={challenge?'New password':'Password'} name="password"/>
        <button>{challenge?'Set password':'Sign in'}</button></form>}<p role="alert">{error}</p></main>}
  </>
}

function Desk({role,switchRole}:{role:string,switchRole:(next:string)=>void}){
  const [data,setData]=useState<Board>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [expired,setExpired]=useState(false)
  const expiredRef=useRef(false)
  const [offline,setOffline]=useState(false)
  const [notice,setNotice]=useState('')
  useEffect(()=>{
    if(!notice)return
    const timeout=setTimeout(()=>setNotice(''),6500)
    return ()=>clearTimeout(timeout)
  },[notice])
  const entry=useRef<HTMLDialogElement>(null)
  const [jobFilter,setJobFilter]=useState('All')
  const [focus,setFocus]=useState(false)
  const [history,setHistory]=useState(false)
  const [pane,setPane]=useState('Dispatch')
  const [centre,setCentre]=useState('central')
  const [sources,setSources]=useState<Record<string,string>>({})
  const [filter,setFilter]=useState('')
  const [stamp,setStamp]=useState(0)
  const retry=useRef(new Map<string,string>())
  const lock=useRef(false)
  async function request(path:string,body?:URLSearchParams,key?:string){
    if(expiredRef.current)throw Error('Practice session expired.')
    const headers:Record<string,string>={}
    if(local) headers['X-Demo-Role']=role
    else {
      const token=(await fetchAuthSession()).tokens?.accessToken
      if(!token) throw Error('Session expired. Sign in again.')
      headers.Authorization='Bearer '+token.toString()
    }
    if(hosted)headers['X-Rehearsal']=await session()
    if(key) headers['Idempotency-Key']=key
    const response=await fetch('/api/v1/'+path,{method:body?'POST':'GET',headers,body,signal:AbortSignal.timeout(hosted&&!body?95000:15000)})
    if(hosted&&response.status===401){
      expiredRef.current=true
      setExpired(true)
      entry.current?.close()
      throw Error('Practice session expired. Reset the demo to start again.')
    }
    if(response.status>=500) throw Error('The desk is unavailable. Retry the same action when connected.')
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
        if(action==='deliver'||action==='cancel')setHistory(true)
        if(action==='request'){setFilter('');setFocus(false);entry.current?.close()}
        if(action!=="resize") formElement?.reset()
        if(action==='register'){
          const editor=formElement?.closest('details')
          if(editor)editor.open=false
        }
        const messages:Record<string,string>={receive:'Stock received',request:'Request added',register:data?.capacity?'Capacity updated':'Capacity registered',reserve:'Stock reserved',resize:'Request updated',approve:'Transfers approved',cancel:'Supplies released',claim:'Delivery claimed',pickup:'Pickup recorded',deliver:'Delivery confirmed',weather:'Forecast checked',reopen:'Assignment reopened',return:'Physical return reconciled',partial:'Partial delivery recorded'}
        setNotice(action==='weather'?'Forecast checked':(messages[action]??'Saved')+' · '+receipt.id)
      }
      setData(await request('dashboard'));setOffline(false);setStamp(Date.now())
    } catch(e){setError(e instanceof TypeError || e instanceof DOMException?'Connection interrupted. Refresh to check the latest changes.':e instanceof Error?e.message:'Could not reach the desk. Please refresh.')}
    finally {lock.current=false;setBusy(false)}
  }
  useEffect(()=>{
    void load()
    const timer=setInterval(async()=>{
      if(lock.current || expiredRef.current || document.hidden)return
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
    const prompts:Record<string,string>={cancel:'Release '+id+' and return its supplies to available stock?',reopen:'Reopen '+id+' for another volunteer? Reserved stock stays allocated.',return:'Confirm all remaining supplies for '+id+' have physically returned to the original collection centre. Continue?'}
    if(!prompts[action]||window.confirm(prompts[action])) void load(action,{id})
  }}>{label}</button>
  function form(action:string,label:string,children?:ReactNode,id='',max=10000,initial?:number){
    return <form className={action} onSubmit={e=>{
      e.preventDefault()
      const formElement=e.currentTarget
      const fields=Object.fromEntries(new FormData(formElement)) as Record<string,string>
      void load(action,{...fields,id},formElement)
    }}>{children}<label>{action==='register'?'Units you can carry':action==='resize'?'Total needed':'Quantity'}<input type="number" name="quantity" min="1" max={max} required defaultValue={initial} aria-label={label+' quantity '+id} placeholder={action==='reserve'?'Max '+max:'Qty'}/></label>
      <button disabled={busy}>{label}</button></form>
  }
  const items=<label>Supply<select name="item" aria-label="Supply"><option value="blanket">Blankets</option><option value="jacket">Jackets</option></select></label>
  const zones=(label:string,options?:string[])=><label>{label}<select name="centre" aria-label={label}>{(options??Object.keys(data?.zones??{}).sort()).map(k=><option key={k} value={k}>{data?.zones[k].name}</option>)}</select></label>
  const entries=Object.entries(data?.requests??{}).sort(([a,x],[b,y])=>Number(gap(y)>0)-Number(gap(x)>0)||Number(y.deadline<=stamp/1000)-Number(x.deadline<=stamp/1000)||y.risk-x.risk||x.deadline-y.deadline||a.localeCompare(b))
  const jobs=Object.entries(data?.assignments??{}).sort(([a],[b])=>Number(b.slice(1))-Number(a.slice(1)))
  const openJobs=jobs.filter(([,j])=>j.status==='OPEN')
  const underway=jobs.filter(([,j])=>['CLAIMED','IN_TRANSIT'].includes(j.status))
  const waiting=openJobs.reduce((total,[,j])=>total+j.quantity,0)
  const remaining=(data?.capacity??0)-jobs.reduce((count,[,j])=>count+(['CLAIMED','IN_TRANSIT'].includes(j.status)?j.quantity:0),0)
  const matches=entries.filter(([,r])=>(!focus||gap(r)>0)&&(r.shelter+' '+data?.zones[r.zone].name).toLowerCase().includes(filter.trim().toLowerCase()))
  const stock=(k:string,item:string)=>data?.inventory?.[k==='central'?item:k+'/'+item]
  const alerts=data?.alerts??[]
  const f=data?.forecast
  const plans=data?.plans
  const alternative=plans && (plans.first.urgentUnits>=plans.largest.urgentUnits?plans.first:plans.largest)
  const menu=admin?['Dispatch','Allocation','Network','Stock','Activity']:driver?['Deliveries']:['Requests']
  const title=!data?'Connecting to desk':driver?'Delivery board':admin?({Dispatch:'Operations desk',Stock:'Stock ledger',Network:'Shelter network',Allocation:'Allocation review',Activity:'Activity log'} as Record<string,string>)[pane]:'Shelter requests'
  const shortage=entries.reduce((n,[,r])=>n+gap(r),0)
  const show=(p:string)=>{
    if(['Unfilled units','Unclaimed jobs','Units delivered'].includes(p)){
      const demand=p==='Unfilled units'
      setFocus(demand);setFilter('');setJobFilter(demand?'All':p==='Unclaimed jobs'?'Open':'Delivered')
      requestAnimationFrame(()=>document.getElementById(demand?'demand':'deliveries')?.focus())
      return
    }
    setJobFilter('All');setError('');setPane(p);setFilter('');setFocus(false);setNotice('');window.scrollTo(0,0)}
  if(expired)return <main><section className="handoff" role="alert">
    <h1>Practice session expired</h1><p>The server no longer has this desk. Start a new practice session with the original sample data. Pending changes will not carry over.</p>
    <button onClick={()=>{sessionStorage.removeItem('desk');location.reload()}}>Start fresh desk</button>
  </section></main>
  return <div className={admin?"shell":"shell single"}>
    <nav aria-label="Workspace" hidden={!data}><small>WORKSPACE</small>{menu.map(p=><button key={p} aria-pressed={p===pane||!admin} onClick={()=>show(admin?p:'Dispatch')}><SymbolMark name={p}/>{p}</button>)}
      {admin && <div className="rail"><small>DELHI / IST</small><p>6 collection zones</p><p>Updated {time(stamp/1000)}</p></div>}
    </nav>
    <main>
      <small>DELHI &nbsp; / &nbsp; {data?.actor.role??'WORKSPACE'}</small>
      <div className="title"><h1>{title}</h1><button className="quiet" disabled={busy} onClick={()=>load()}>Refresh ↻</button></div>
      {data&&<p className="workspace-context">{admin?({Dispatch:'Track urgent shelter demand and coordinate the next handoff.',Allocation:'Compare coverage, review proposed transfers and approve stock reservations.',Network:'Inspect collection zones, shelter demand and active transfers.',Stock:'Receive donations and reconcile available, reserved and delivered supplies.',Activity:'Review the recorded history of operational changes.'} as Record<string,string>)[pane]:driver?'Register carrying capacity, claim a delivery and confirm each physical handoff.':'Submit supply needs and track their allocation and delivery.'} <span>Last updated {time(stamp/1000)} IST.</span></p>}
      {offline&&<p role="alert">Updates paused. Showing data from {time(stamp/1000)} IST. Refresh to reconnect.</p>}{error&&<p role="alert">{error}</p>}<div role="status">{busy?(hosted&&!data?'Opening your practice desk. The server may take a minute to wake up.':'Updating…'):notice}</div>
      {!data&&busy&&<div className="skeleton" aria-hidden="true"><i/><i/><i/></div>}
      {data&&<div key={pane} className="view">
        {admin && alerts.length>0 && <details className="alerts"><summary>{alerts.length} operational {alerts.length===1?'alert':'alerts'} · {alerts[0]}</summary>
          {alerts.slice(1).map((x,i)=><p key={i}>{x}</p>)}<p>Updated with each refresh. Open deliveries expire after one hour.</p></details>}
        {pane==='Stock'&&<>
          <h2>Receive supplies</h2>{form('receive','Receive',<>{zones('Receiving centre')}{items}</>)}
          <InventoryChart data={data}/><h2>By collection centre</h2>
          {Object.keys(data.inventory??{}).length?<div className="scroll" tabIndex={0} role="region" aria-label="Inventory by collection centre"><table><thead><tr>{['Centre','Item','Available','Reserved','In transit','Delivered'].map(x=><th key={x}>{x}</th>)}</tr></thead>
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
            {hosted?<p>Hourly refresh</p>:<button className="quiet" disabled={busy||stamp/1000-f.attempted<300} onClick={()=>load('weather')}>{stamp/1000-f.attempted<300?'Checked recently':'Check forecast'}</button>}</section>
          {!plans.recommended.lines.length?<section className="handoff" aria-label="Allocation outcome">
            <small>DISPATCH UPDATE</small>
            <h2>{waiting?waiting+' units awaiting pickup':underway.length?'Deliveries in progress':shortage?'Matching supplies needed':entries.length?'All requests covered':'No shelter requests yet'}</h2>
            {openJobs.map(([id,j])=><div className="dispatchLine" key={id}>
              <span>{data.zones[j.centre].name} → {data.requests[j.request].shelter}</span>
              <b>{j.quantity} {data.requests[j.request].item}{j.quantity===1?'':'s'}</b>
            </div>)}
            <p>{shortage?shortage+' units still need supplies.':'No unmet demand.'} {waiting?'Volunteers must claim each transfer before pickup.':underway.length?'Check the delivery board for progress.':''}</p>
            {local&&waiting>0?<button onClick={()=>switchRole('VOLUNTEER')}>Open volunteer board</button>:
              <button onClick={()=>show(waiting||underway.length||!entries.length?'Dispatch':shortage?'Stock':'Activity')}>{waiting||underway.length?'View dispatch':!entries.length?'Open requests':shortage?'Receive supplies':'Review handoffs'}</button>}
          </section>:<>
          {alternative&&alternative.urgentUnits>plans.recommended.urgentUnits&&
            <section className="impact" aria-label="Allocation tradeoff">
              <b>Review high-exposure coverage</b>
              <p>{alternative.strategy} would cover {alternative.urgentUnits} high-exposure units. Priority covers {plans.recommended.urgentUnits} while sharing stock across {plans.recommended.reached} requests. Check the deadlines before approving.</p>
              <button className="quiet" onClick={()=>show('Dispatch')}>Reserve manually</button>
            </section>}
          <div className="title"><h2>Proposed transfers</h2>
          <button disabled={busy||!plans.recommended.lines.length||plans.recommended.lines.length>20} onClick={()=>load('approve',{id:plans.token})}>Approve {plans.recommended.supplied} units</button></div>
          <p>{shortage-plans.recommended.supplied} units would remain unmet. Only unreserved demand is considered.</p>
          {alternative&&alternative.urgentUnits<=plans.recommended.urgentUnits&&plans.recommended.urgentUnits!==plans.first.urgentUnits&&<p className="impact">High-exposure requests would receive <b>{plans.recommended.urgentUnits} units</b> under this plan, compared with <b>{plans.first.urgentUnits}</b> in arrival order.</p>}
          {plans.recommended.lines.length>20&&<p>More than 20 transfers. Reserve some individually before approving.</p>}

          {plans.recommended.lines.map(l=>{
            const r=data.requests[l.request]
            return <article key={l.request+l.centre}><div><b>{data.zones[l.centre].name} → {r.shelter}</b>
              <p>{l.request} · {l.distance} km · {risk[r.risk]} exposure · due {time(r.deadline)} IST</p></div>
              <span className="tag">Priority {l.score}/100</span><b>{l.quantity} {r.item}{l.quantity===1?'':'s'}</b></article>
          })}
          <details><summary>How are transfers ranked?</summary><p>High-exposure requests are allocated first, followed by medium and low exposure. Within each tier, the planner shares available stock where feasible, then prioritizes by score. It prefers a centre that can supply the full allocation, using distance to break ties. These are planning assumptions, not road routing or field outcome predictions.</p></details>
          <h2>Compare strategies</h2><Comparison plans={plans} demand={shortage}/><p>Same stock and demand. High exposure counts units assigned to requests marked high. Distances sum straight-line zone estimates per transfer.</p>
          <div className="scroll" tabIndex={0} role="region" aria-label="Allocation strategy comparison"><table><thead><tr><th>Method</th><th>Units</th><th>High exposure</th><th>Requests served</th><th>Transfers</th><th>km</th></tr></thead>
          <tbody>{[plans.recommended,plans.first,plans.largest].map(p=><tr key={p.strategy}><td>{p.strategy}</td><td>{p.supplied}</td><td>{p.urgentUnits}</td><td>{p.reached}</td><td>{p.lines.length}</td><td>{p.km}</td></tr>)}</tbody></table></div>
          </>}
        </>}
        {pane==='Dispatch'&&<>
          {admin&&<Overview data={data} shortage={shortage} show={show}/>}
          {driver?(data.capacity?<><aside aria-label="Volunteer carrying capacity"><div><b>{remaining} of {data.capacity}</b> units free</div><span>{data.capacity-remaining} assigned</span><progress aria-label="Assigned carrying capacity" value={data.capacity-remaining} max={data.capacity}/></aside>
            <details className="capacityEditor"><summary>Change capacity</summary>
              <p>Enter the total you can carry. Your current load is {data.capacity-remaining} units.</p>
              {form('register','Save capacity',null,'',10000,data.capacity)}
            </details></>:form('register','Register capacity')):<>
            <div className="title queue"><h2 id="demand" tabIndex={-1}>Demand by shelter</h2>
              <button onClick={()=>{setError('');entry.current?.showModal()}}>＋ New request</button>
            </div>
            <dialog ref={entry} aria-labelledby="entry-title" onCancel={e=>{if(busy)e.preventDefault()}}>
            <div className="title"><h2 id="entry-title">New shelter request</h2>
              <button aria-label="Close request" className="quiet" disabled={busy} onClick={()=>entry.current?.close()}>Close ×</button></div>
            <p>Enter the full amount needed. You can reserve supplies after saving.</p>
            {error&&<p role="alert">{error}</p>}
            {form('request','Add request',<><label>Shelter name<input name="shelter" aria-label="Shelter name" maxLength={80} placeholder="Enter name" required/></label>{zones('Shelter zone')}{items}
              <label>Exposure<select name="risk" defaultValue="2" aria-label="Exposure"><option value="1">Low exposure</option><option value="2">Medium exposure</option><option value="3">High exposure</option></select></label>
              <label>Deadline<select name="hours" defaultValue="24" aria-label="Deadline">{[3,6,12,24,48,72].map(h=><option key={h} value={h}>Within {h}h</option>)}</select></label></>)}
            </dialog>
            <div className="tools">
            {entries.length>0&&<div className="switch"><button aria-pressed={!focus} onClick={()=>setFocus(false)}>All ({entries.length})</button><button aria-pressed={focus} onClick={()=>setFocus(true)}>Unfilled ({entries.filter(([,r])=>gap(r)>0).length})</button></div>}
            {entries.length>0&&<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} aria-label="Find shelter" placeholder="Find shelter or zone"/>}</div>
            {!entries.length&&<p className="empty">No requests yet. Choose New request to record a shelter’s needs.</p>}
            {entries.length>0&&!matches.length&&<p>No matching shelters. <button className="quiet" onClick={()=>{setFilter('');setFocus(false)}}>Clear search</button></p>}
            <section className="requests">{matches.map(([id,r])=>{
              const units=(k:string)=>stock(k,r.item)?.available??0
              const choices=Object.keys(data.zones).filter(k=>units(k)>0).sort((a,b)=>
                Number(units(b)>=gap(r))-Number(units(a)>=gap(r))||
                Number(b===r.zone)-Number(a===r.zone)||units(b)-units(a)||a.localeCompare(b))
              const source=choices.includes(sources[id])?sources[id]:choices[0]
              const limit=Math.min(gap(r),units(source))
              return <article key={id} className={gap(r)===0?'covered':''}><div><b>{r.shelter}</b> · {id} · {data.zones[r.zone].name}
                <p>{r.required} {r.item}{r.required===1?'':'s'} · {gap(r)} outstanding · {r.committed} allocated · {r.delivered} delivered</p>
                {r.delivered<r.required&&<p className="timing"><span className={r.risk===3?'urgent':''}>{risk[r.risk]} exposure</span> · <Due seconds={r.deadline-stamp/1000}/> · {time(r.deadline)} IST</p>}
                <div className="meter" aria-hidden="true"><i style={{width:100*r.delivered/r.required+'%'}}/><em style={{width:100*r.committed/r.required+'%'}}/></div></div>
                {admin?(gap(r)===0?<span className="tag">{r.committed?'Fully allocated':'Delivered'}</span>:choices.length?form('reserve','Reserve',<label>Source · available<select name="centre" value={source} onChange={e=>setSources({...sources,[id]:e.target.value})} aria-label={'Source '+id}>{choices.map(k=><option key={k} value={k}>{data.zones[k].name} · {stock(k,r.item)?.available}</option>)}</select></label>,id,limit):'Awaiting stock'):form('resize','Update total',null,id,10000,r.required)}</article>
            })}</section>
          </>}
          {(driver||admin)&&<><h2 id="deliveries" tabIndex={-1}>Deliveries</h2>
            {admin&&jobs.length>0&&<div className="switch">{['All','Open','In progress','Delivered'].map(x=><button key={x} aria-pressed={jobFilter===x} onClick={()=>setJobFilter(x)}>{x}</button>)}</div>}
            {admin&&jobs.length>0&&!jobs.some(([,j])=>jobMatches(j,jobFilter))&&<p>No deliveries in this view.</p>}
            {!jobs.length&&<p>Reserved supplies will appear here for pickup.</p>}
            {driver&&history&&<div className="next">
              {openJobs.length||underway.length?<><b>{openJobs.length+underway.length} active {openJobs.length+underway.length===1?'delivery':'deliveries'}</b><button onClick={()=>setHistory(false)}>Continue deliveries</button></>:local?<><b>No active deliveries</b><button onClick={()=>switchRole('COORDINATOR')}>Return to coordinator</button></>:<b>No active deliveries</b>}
            </div>}
            {driver&&jobs.length>0&&<div className="switch"><button aria-pressed={!history} onClick={()=>setHistory(false)}>Active</button><button aria-pressed={history} onClick={()=>setHistory(true)}>History</button></div>}
            {driver&&jobs.length>0&&!jobs.some(([,j])=>closed(j)===history)&&<p>{history?'No past deliveries.':'No active deliveries. New assignments appear here.'}</p>}
            {jobs.filter(([,j])=>driver?closed(j)===history:jobMatches(j,jobFilter)).sort(([,a],[,b])=>driver?rank(a)-rank(b):0).map(([id,j])=>{
              const r=data.requests[j.request]
              return <article key={id} className={driver?'trip':''}>{driver&&<div className="tripHead"><small>{id} · {j.quantity} {r.item}{j.quantity===1?'':'s'}</small><span className={"tag "+j.status}>{jobLabel[j.status]}</span></div>}
              {driver?<Journey job={j} need={r} zones={data.zones}/>:<div><b>{data.zones[j.centre].name} → {r.shelter}</b> · {id}<p>{j.quantity} {r.item}{j.quantity===1?'':'s'} · {data.zones[r.zone].name} · {j.request}</p>
              {j.status==='OPEN'&&<p>Claim by {time(j.expires)} IST</p>}</div>}
              {!driver&&<span className={"tag "+j.status}>{jobLabel[j.status]}</span>}
              <div className="actions">{driver&&j.status==='OPEN'&&data.capacity>0&&(stamp/1000>=j.expires?<p>Claim window closed</p>:remaining<j.quantity?<p>Needs {j.quantity} units of capacity · {remaining} free</p>:button('claim',id,'Claim'))}
              {driver&&j.status==='CLAIMED'&&button('pickup',id,'Pick up')}
              {driver&&j.status==='IN_TRANSIT'&&button('deliver',id,'Confirm delivery')}
              {driver&&j.status==='IN_TRANSIT'&&j.quantity>1&&<details><summary>Record partial delivery</summary><p>Enter only the units received by the shelter. Remaining supplies stay in transit.</p>{form('partial','Record partial delivery',null,id,j.quantity-1)}</details>}
              {admin&&j.status==='CLAIMED'&&button('reopen',id,'Reassign volunteer')}
              {admin&&j.status==='IN_TRANSIT'&&button('return',id,'Confirm physical return')}
              {(j.status==='CLAIMED'||(admin&&j.status==='OPEN'))&&button('cancel',id,'Release')}</div></article>
            })}</>}
        </>}
      </div>}
    </main>
  </div>
}
const gap=(r:Need)=>r.required-r.committed-r.delivered
const risk=['','Low','Medium','High']
const date=(v:string|number)=>new Date(v).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Kolkata'})
const time=(seconds:number)=>date(seconds*1000)

function Network({data,centre,select}:{data:Board,centre:string,select:(z:string)=>void}){
  const [street,setStreet]=useState(false)
  const z=data.zones[centre]
  const transfers=data.plans?.recommended.lines.filter(l=>l.centre===centre||data.requests[l.request].zone===centre)??[]
  const at=(k:string)=>Object.entries(data.requests).filter(([,r])=>r.zone===k)
  return <>
    <div className="mapTools">
      <div className="switch"><button aria-pressed={!street} onClick={()=>setStreet(false)}>Zone overview</button>
      <button aria-pressed={street} onClick={()=>setStreet(true)}>Street map</button></div>
      <label>Selected zone <select value={centre} onChange={e=>select(e.target.value)}>{Object.entries(data.zones).map(([key,v])=><option key={key} value={key}>{v.name}</option>)}</select></label>
    </div>
    <p>{street?'The marker shows the zone centre. Confirm the pickup and delivery addresses with the coordinator.':'Numbers show unfilled units. Dashed lines connect proposed transfers. The diagram is not to scale.'}</p>
    <section className="network">
      {street?<Street zone={z} key={centre}/>:<div className="map" aria-label="Delhi service zones">
        <small>N ↑</small>
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d="M67 -4 C61 17 75 18 71 33 S63 49 76 62 S76 90 91 104" stroke="#b4ced2" strokeWidth="3" fill="none"/>
          {data.plans?.recommended.lines.map(l=>{
            const dest=data.requests[l.request].zone
            const [x,y]=position[l.centre], [tx,ty]=position[dest]
            return dest!==l.centre&&<path key={l.centre+l.request} d={`M${x} ${y} Q${(x+tx)/2} ${Math.min(y,ty)-9} ${tx} ${ty}`} fill="none" vectorEffect="non-scaling-stroke" stroke={centre===dest||centre===l.centre?'#a53e17':'#736477'} strokeWidth="2" strokeDasharray="5 4"/>
          })}
        </svg><i>Yamuna</i>
        {Object.entries(data.zones).map(([k,v])=><button key={k} data-zone={k} aria-pressed={centre===k}
          style={{left:position[k][0]+'%',top:position[k][1]+'%'}} onClick={()=>select(k)}>
            <b>{at(k).reduce((sum,[,r])=>sum+gap(r),0)}</b>{v.name}</button>)}
      </div>}
      <div><small>ZONE SUMMARY</small><h2>{z.name}</h2>
        <p>{at(centre).reduce((n,[,r])=>n+gap(r),0)} units outstanding</p>
        <p>{Object.entries(data.inventory??{}).filter(([id])=>id.startsWith(centre+'/')||(centre==='central'&&!id.includes('/'))).reduce((n,[,v])=>n+v.available,0)} units in stock</p>
        <div className="breakdown">{['blanket','jacket'].map(item=>{
          const stock=data.inventory?.[centre==='central'?item:centre+'/'+item]?.available??0
          const needed=at(centre).reduce((n,[,r])=>n+(r.item===item?gap(r):0),0)
          return <div key={item}><b>{item==='blanket'?'Blankets':'Jackets'}</b><span>{needed} needed · {stock} available</span></div>
        })}</div>
        <a target="_blank" rel="noreferrer" href={'https://www.openstreetmap.org/#map=14/'+z.lat+'/'+z.lon}>Open street map ↗</a>
        {transfers.length>0&&<section className="routes"><h3>Proposed transfers</h3>
          {transfers.map(l=>{
            const need=data.requests[l.request]
            return <div key={l.request+l.centre}><b>{data.zones[l.centre].name} → {need.shelter}</b>
              <p>{l.quantity} {need.item}{l.quantity===1?'':'s'} · {l.distance?l.distance+' km estimate':'Within zone'}</p></div>
          })}</section>}
        <h3>Shelter requests</h3>
        {at(centre).map(([id,r])=><article key={id}><div><b>{r.shelter}</b><p>{gap(r)} outstanding · {r.item}</p></div></article>)}
        {!at(centre).length&&<p>No requests in this zone.</p>}
      </div>
    </section>
  </>
}

function Landing(){
  const [step,choose]=useState(0)
  const samples=[[12,0,0],[4,8,0],[4,0,8]][step]
  const steps=[
    ['Receive','Twelve blankets arrive','A coordinator logs a donation at Connaught Place. All 12 blankets are available.'],
    ['Reserve','Eight set aside for tonight','A shelter in Saket requests eight. The coordinator approves the transfer, leaving four for other shelters.'],
    ['Deliver','One volunteer takes the load','The volunteer claims eight blankets, records pickup and confirms arrival. The desk can trace every handoff.']
  ]
  return <><header><Brand/><a className="enter" href="#desk">{hosted?'Try the demo':local?'Open local demo':'Staff sign-in'} ↗</a></header>
    <main className="front">
      <div><small>DELHI / WINTER RELIEF</small><h1>From a shelf<br/>to a shelter<span className="stop">.</span></h1>
      <p>When a cold night sets in, see which Delhi shelters still need blankets, where to find them and who can deliver them.</p>
      <a className="enter" href="#desk">Open dispatch desk →</a>{hosted&&<a className="watchDemo" href="https://warmrelay.vercel.app/demo.html">Watch demo · 2:03</a>}</div>
      <figure aria-label="Illustration of folded winter blankets ready for dispatch">
        <svg viewBox="0 0 420 390" aria-hidden="true">
          <defs>
            <pattern id="weave" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M0 0L6 6M6 0L0 6" stroke="#fff" opacity=".17" strokeWidth=".8"/></pattern>
            <linearGradient id="fold" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#281909" stopOpacity=".17"/><stop offset=".32" stopColor="white" stopOpacity=".05"/><stop offset=".72" stopColor="#291b13" stopOpacity=".12"/><stop offset="1" stopColor="#211021" stopOpacity=".32"/></linearGradient>
          </defs>
          <circle cx="218" cy="196" r="181" fill="#e8d7bd"/>
          <ellipse cx="208" cy="323" rx="180" ry="22" fill="#413336" opacity=".13"/>
          {['#473852','#b95027','#ede3cf'].map((c,i)=><g key={c} transform={'translate('+(i%2?65:43)+' '+(250-i*79)+')'}>
            <path d="M32 0H278Q331 0 331 41T278 82H32Q0 82 0 41T32 0" fill={c} stroke="#413339" strokeWidth="2"/>
            <path d="M30 18H286Q310 18 310 40T286 63H31Q14 63 14 40T31 18" stroke="#2f2234" strokeOpacity=".5" fill="none" strokeWidth="2" strokeDasharray="4 4"/>
            <path d="M70 1V81M90 1V81" stroke={i===2?'#65455d':'#fff3dc'} strokeWidth="8"/>
            <rect width="331" height="82" rx="39" fill="url(#weave)"/>
            <rect width="331" height="82" rx="39" fill="url(#fold)"/>
            <path d="M165 0H226V82H165Z" fill="#f8efda" stroke="#503a35"/>
            <path d="M183 29l7 23 6-15 6 15 7-23" fill="none" stroke="#443452" strokeWidth="4"/>
          </g>)}
          <path d="M299 36v42m-18-32 36 22m-36 0 36-22M114 33v32M98 49h32" stroke="#71475b" strokeWidth="4"/>
        </svg>
        <figcaption>Delhi &nbsp; / &nbsp; 6 collection zones</figcaption>
      </figure>
      <section className="story" aria-label="Example delivery">
        <div><small>Follow a sample delivery</small><div className="steps">{steps.map(([label],i)=><button key={i} aria-pressed={step===i} onClick={()=>choose(i)}>0{i+1} {label}</button>)}</div></div>
        <div aria-live="polite"><div key={step} className="view"><h2>{steps[step][1]}</h2><p>{steps[step][2]}</p></div></div>
        <div className="sample" aria-label="Sample blanket inventory">
          <div className="swatches" aria-hidden="true">{Array.from({length:12},(_,i)=><i key={i} className={i<samples[0]?'ready':samples[1]?'held':'arrived'}/>)}</div>
          <div aria-live="polite" className="sampleCounts">{['Available','Reserved','Delivered'].map((name,i)=><span key={name}><b>{samples[i]}</b> {name}</span>)}</div>
        </div>
      </section>
      <section className="impact" aria-labelledby="impact-title">
        <div><small>THE ALLOCATION ENGINE</small><h2 id="impact-title">Put the highest exposure first.</h2><p>Compare allocation strategies before approving transfers. Keep every unit traceable from donation to delivery.</p></div>
        <div className="impact-evidence"><div><b>85.90%</b><span>High-exposure demand covered</span></div><div><b>67.48%</b><span>Arrival-order baseline</span></div><div><b>10,000</b><span>Seeded simulation scenarios</span></div><p>Aggregate synthetic benchmark, not measured field outcomes. <a href="https://github.com/Pavan3030-pr/WarmRelay#readme">Review methodology</a>.</p></div>
      </section>
    </main></>
}

const jobLabel:Record<string,string>={OPEN:'Awaiting volunteer',CLAIMED:'Ready for pickup',IN_TRANSIT:'In transit',DELIVERED:'Delivered',CANCELLED:'Released'}
const closed=(j:Job)=>['DELIVERED','CANCELLED'].includes(j.status)
const rank=(j:Job)=>['IN_TRANSIT','CLAIMED','OPEN','DELIVERED','CANCELLED'].indexOf(j.status)
const position:Record<string,number[]>={central:[54,40],north:[54,12],east:[85,27],west:[24,23],southwest:[15,57],south:[52,83]}

function SymbolMark({name}:{name:string}){
  const icons:Record<string,string>={
    Dispatch:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    Allocation:'M3 6h18M3 12h13M3 18h8',
    Network:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z M9 3v15M15 6v15',
    Stock:'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4M12 11v10M8 5l9 4',
    Activity:'M3 12h4l3-8 4 16 3-8h4'
  }
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={icons[name]??icons.Stock}/></svg>
}

function Overview({data,shortage,show}:{data:Board,shortage:number,show:(p:string)=>void}){
  const needs=Object.values(data.requests)
  const total=needs.reduce((n,r)=>n+r.required,0)
  const delivered=needs.reduce((n,r)=>n+r.delivered,0)
  const pending=Object.values(data.assignments).filter(j=>j.status==='OPEN').length
  const active=Object.values(data.assignments).filter(j=>j.status==='IN_TRANSIT'||j.status==='CLAIMED').length
  const ready=data.plans?.recommended.supplied??0
  const available=Object.values(data.inventory??{}).reduce((n,s)=>n+s.available,0)
  return <section className="overview" aria-label="Dispatch summary">
    <div className="totals">{[[shortage,'Unfilled units'],[available,'In stock'],[pending,'Unclaimed jobs'],[delivered,'Units delivered']].map(([n,label])=><button key={label} onClick={()=>show(label==='In stock'?'Stock':String(label))}><b>{n}</b>{label} <span aria-hidden="true">↗</span></button>)}</div>
    <div className="coverage"><Meter parts={[delivered,total-delivered-shortage,shortage]}/>
      <div className="key"><span>{delivered} delivered</span><span>{total-delivered-shortage} allocated</span><span>{shortage} unfilled</span></div>
    </div>
    <div className="next"><div>{ready? <b>{ready} units ready to allocate</b>:shortage?'Matching supplies needed':pending?'Waiting for a volunteer':active?'Volunteer deliveries in progress':!total?'Start with a donation or a shelter request.':'All requests covered'}
      {ready>0&&<p>{shortage-ready} units would still be needed after approval.</p>}</div>
      <button onClick={()=>show(ready?'Allocation':shortage||!total?'Stock':pending||active?'Network':'Activity')}>{ready?'Review allocation →':shortage||!total?'Receive supplies →':pending||active?'View zones →':'View handoffs →'}</button></div>
  </section>
}

function Meter({parts}:{parts:number[]}){
  const sum=parts.reduce((n,x)=>n+x,0)
  return <div aria-hidden="true" className="bar">{parts.map((v,i)=><i key={i} style={{width:(sum?100*v/sum:0)+'%'}}/>)}</div>
}

function InventoryChart({data}:{data:Board}){
  return <section className="chart"><h2>Where supplies are now</h2>
    {['blanket','jacket'].map(item=>{
      const rows=Object.entries(data.inventory??{}).filter(([id])=>id.split('/').pop()===item)
      const totals=(['available','reserved','transit','delivered'] as const).map(field=>rows.reduce((n,[,s])=>n+s[field],0))
      return <div key={item}><b>{item==='blanket'?'Blankets':'Jackets'} · {totals.reduce((a,b)=>a+b,0)} received</b><Meter parts={totals}/>
      <div className="key">{['available','reserved','in transit','delivered'].map((label,i)=><span key={label}>{totals[i]} {label}</span>)}</div></div>
    })}</section>
}

function Comparison({plans,demand}:{plans:NonNullable<Board['plans']>,demand:number}){
  if(!demand)return <p>No unfilled demand to compare.</p>
  return <section className="chart">
    {[plans.recommended,plans.first,plans.largest].map(p=><div key={p.strategy}>
      <b>{p.strategy} · {p.urgentUnits} high-exposure units of {p.supplied} allocated</b>
      <Meter parts={[p.urgentUnits,p.supplied-p.urgentUnits,demand-p.supplied]}/>
    </div>)}<div className="key"><span>High exposure</span><span>Other allocations</span><span>Unfilled</span></div>
  </section>
}

function jobMatches(job:Job,mode:string){
  return mode==='All'||(mode==='In progress'?['CLAIMED','IN_TRANSIT'].includes(job.status):job.status===mode.toUpperCase())
}
function Due({seconds}:{seconds:number}){
  const minutes=Math.ceil(Math.abs(seconds)/60)
  const label=minutes>=60?Math.floor(minutes/60)+'h '+minutes%60+'m':minutes+'m'
  return <span className={seconds<=10800?'urgent':''}>{seconds<=0?label+' overdue':'Due in '+label}</span>
}
function Journey({job,need,zones}:{job:Job,need:Need,zones:Board['zones']}){
  const stage=['OPEN','CLAIMED','IN_TRANSIT','DELIVERED'].indexOf(job.status)
  return <>{stage>=0&&<ol className="progress" aria-label="Delivery steps">{['Claim','Pick up','Deliver'].map((step,i)=><li key={i} aria-current={stage===i?'step':undefined} className={stage>i?'done':''}>{stage>i?'✓ ':''}{step}</li>)}</ol>}
  <div className="journey">
    <div><small>Collect from</small><b>{zones[job.centre].name}</b>
      {job.status==='OPEN'&&<p>Claim by {time(job.expires)} IST</p>}</div>
    <div><small>Deliver to</small><b>{need.shelter}</b>
      <p>{zones[need.zone].name} · {job.request}</p>
      {!closed(job)&&<p>Due {time(need.deadline)} IST</p>}</div>
    {!closed(job)&&<p>{job.status==='IN_TRANSIT'?'Confirm only after the shelter receives the supplies.':job.status==='CLAIMED'?'Record pickup once you have the supplies.':'Claim only if you can make the delivery window.'}</p>}
  </div></>
}

function Street({zone}:{zone:Zone}){

  const {lat,lon}=zone
  const bounds=[lon-.025,lat-.02,lon+.025,lat+.02].join(',')
  return <div className="street"><iframe key={zone.name} title={zone.name+' area map'} referrerPolicy="no-referrer"
    src={'https://www.openstreetmap.org/export/embed.html?bbox='+bounds+'&layer=mapnik&marker='+lat+','+lon}/>
    <p>Map unavailable? Switch to Zone overview for stock and transfer details.</p></div>
}

createRoot(document.getElementById('root')!).render(<App/>)
