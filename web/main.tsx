import {useEffect,useState,useRef,FormEvent,ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {Amplify} from 'aws-amplify'
import {signIn,signOut,fetchAuthSession,confirmSignIn} from 'aws-amplify/auth'
import './style.css'

const local=import.meta.env.DEV && !import.meta.env.VITE_POOL_ID
const pool=import.meta.env.VITE_POOL_ID, client=import.meta.env.VITE_CLIENT_ID
if(pool && client) Amplify.configure({Auth:{Cognito:{userPoolId:pool,userPoolClientId:client}}})

type Stock={available:number,reserved:number,transit:number,delivered:number}
type Need={shelter:string,item:string,required:number,committed:number,delivered:number}
type Job={request:string,quantity:number,status:string,driver:string}
type Board={actor:{id:string,role:string},capacity:number,inventory?:Record<string,Stock>,
  requests:Record<string,Need>,assignments:Record<string,Job>,
  audit?:{revision:number,time:string,actor:string,action:string,quantity:number,id:string}[]}

function Brand(){
  return <strong><svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32">
    <path d="M3 6l8 20 5-12 5 12 8-20" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round"/>
    <circle cx="16" cy="6" r="3" fill="#b9552a"/></svg>WarmRelay</strong>
}

function App(){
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
  return <>
    <header><Brand/>{local?<label>Local demo <select aria-label="Demo role" value={role} onChange={e=>setRole(e.target.value)}>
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
  const [notice,setNotice]=useState('')
  const [pane,setPane]=useState('Dispatch')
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
        setNotice('Saved · '+receipt.id+' · revision '+receipt.revision)
      }
      setData(await request('dashboard'))
    } catch(e){setError(e instanceof Error?e.message:'Could not reach the desk. Please refresh.')}
    finally {lock.current=false;setBusy(false)}
  }
  useEffect(()=>{void load()},[])
  const admin=data?.actor.role==='COORDINATOR'
  const driver=data?.actor.role==='VOLUNTEER'
  const button=(action:string,id:string,label:string)=><button className={action==="cancel"?"release":""} key={action} disabled={busy} onClick={()=>{
    if(action!=='cancel'||window.confirm('Release '+id+' and return its supplies to available stock?')) void load(action,{id})
  }}>{label}</button>
  function form(action:string,label:string,children?:ReactNode,id='',max=10000,initial?:number){
    return <form onSubmit={e=>{
      e.preventDefault()
      const formElement=e.currentTarget
      const fields=Object.fromEntries(new FormData(formElement)) as Record<string,string>
      void load(action,{...fields,id},formElement)
    }}>{children}<input type="number" name="quantity" min="1" max={max} required defaultValue={initial} aria-label={label+' quantity '+id} placeholder="Qty"/>
      <button disabled={busy}>{label}</button></form>
  }
  const items=<select name="item" aria-label="Supply"><option value="blanket">Blankets</option><option value="jacket">Jackets</option></select>
  const open=Object.values(data?.assignments??{}).filter(j=>j.status==='OPEN').length
  const outstanding=Object.values(data?.requests??{}).reduce((sum,r)=>sum+r.required-r.committed-r.delivered,0)
  return <main>
    <small>WINTER RELIEF / {data?.actor.role??'WORKSPACE'}</small>
    <div className="title"><h1>{driver?'Delivery board':admin?'Operations desk':'Shelter requests'}</h1>
      <button className="quiet" disabled={busy} onClick={()=>load()}>Refresh ↻</button></div>
    {error&&<p role="alert">{error}</p>}<div role="status">{busy?'Updating…':notice}</div>
    {data&&<>
      {admin&&<nav>{['Dispatch','Stock','Activity'].map(p=><button key={p} aria-pressed={pane===p} onClick={()=>setPane(p)}>{p}</button>)}</nav>}
      {pane==='Stock'&&<>
        <h2>Receive supplies</h2>{form('receive','Receive',items)}
        <h2>Stock ledger</h2>
        <div className="scroll"><table><thead><tr>{['Item','Available','Reserved','In transit','Delivered'].map(x=><th key={x}>{x}</th>)}</tr></thead>
          <tbody>{Object.entries(data.inventory??{}).map(([id,s])=><tr key={id}><td>{id}</td><td>{s.available}</td><td>{s.reserved}</td><td>{s.transit}</td><td>{s.delivered}</td></tr>)}</tbody></table></div>
        {!Object.keys(data.inventory??{}).length&&<p>No receipts yet. Enter a donation above.</p>}
      </>}
      {pane==='Activity'&&<><h2>Latest changes</h2>{!data.audit?.length&&<p>No activity recorded.</p>}
        {data.audit?.slice().reverse().map(a=><article key={a.revision}><span>#{a.revision} · {a.action} · {a.id} × {a.quantity}</span><span>By {a.actor}</span><time>{new Date(a.time).toLocaleString()}</time></article>)}</>}
      {pane==='Dispatch'&&<>
        {admin&&<aside aria-label="Shift summary">
          <div><b>{outstanding}</b> units still needed</div>
          <div><b>{open}</b> awaiting a volunteer</div>
          <button className="quiet" onClick={()=>setPane('Stock')}>Available · {data.inventory?.blanket?.available??0} blankets / {data.inventory?.jacket?.available??0} jackets →</button>
        </aside>}
        {driver?(data.capacity?<p>Carrying capacity · {data.capacity} units</p>:form('register','Register capacity')):<>
          <h2>New request</h2>{form('request','Add request',<><input name="shelter" aria-label="Shelter name" maxLength={80} placeholder="Shelter name" required/>{items}</>)}
          <h2>Demand by shelter</h2>
          {!Object.keys(data.requests).length&&<p>No requests yet. Record the first shelter’s needs above.</p>}
          {Object.entries(data.requests).map(([id,r])=>{
            const remaining=r.required-r.committed-r.delivered
            const available=data.inventory?.[r.item]?.available??0
            return <article key={id}><div><b>{r.shelter}</b> · {id}
              <p>{r.required} {r.item}{r.required===1?'':'s'} · {remaining} outstanding · {r.committed} allocated · {r.delivered} delivered</p>
              <div className="meter" aria-hidden="true"><i style={{width:100*r.delivered/r.required+'%'}}/><em style={{width:100*r.committed/r.required+'%'}}/></div></div>
              {admin?(remaining===0?<span className="tag">{r.committed?'Fully allocated':'Delivered'}</span>:available?form('reserve','Reserve',<span>{available} available</span>,id,Math.min(available,remaining)): 'Awaiting stock'):
                form('resize','Update total',null,id,10000,r.required)}</article>
          })}
        </>}
        {(driver||admin)&&<><h2>Deliveries</h2>
          {!Object.keys(data.assignments).length&&<p>Reserved supplies will appear here for pickup.</p>}
          {Object.entries(data.assignments).map(([id,j])=>{
            const r=data.requests[j.request]
            return <article key={id}><div><b>{r.shelter}</b> · {id}<p>{j.quantity} {r.item}{j.quantity===1?'':'s'} · Request {j.request}</p></div>
              <div className="handoff"><span className="tag">{{OPEN:'Awaiting volunteer',CLAIMED:'Ready for pickup',IN_TRANSIT:'In transit',DELIVERED:'Delivered',CANCELLED:'Released'}[j.status]}</span></div>
              <div className="actions">{driver&&j.status==='OPEN'&&data.capacity>0&&button('claim',id,'Claim')}
                {driver&&j.status==='CLAIMED'&&button('pickup',id,'Pick up')}
                {driver&&j.status==='IN_TRANSIT'&&button('deliver',id,'Confirm delivery')}
                {(j.status==='CLAIMED'||(admin&&j.status==='OPEN'))&&button('cancel',id,'Release')}</div>
            </article>
          })}</>}
      </>}
    </>}
  </main>
}
createRoot(document.getElementById('root')!).render(<App/>)
