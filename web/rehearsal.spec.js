import {test,expect} from '@playwright/test'

test('private practice desk, approved plan, mobile handoff and reset',async({page,request})=>{
  let calls=0
  await page.route('**/api/**',route=>{calls++;return route.abort()})
  const start=Date.now()
  const landing=await page.goto('/')
  await expect(page.getByText('Open dispatch desk')).toBeVisible()
  expect(calls).toBe(0)
  if(process.env.LIVE==='yes')expect(landing.headers()['x-vercel-id']).toBeTruthy()
  console.log('Landing without API:',Date.now()-start,'ms and',calls,'API calls')
  await page.unroute('**/api/**')
  const health=await request.get('/api/v1/health',{timeout:90000})
  expect(health.ok()).toBeTruthy()
  const runtime=await health.json()
  console.log('Runtime',runtime)
  if(process.env.LIVE==='yes'){
    expect(runtime.vendor).toMatch(/Amazon/)
    const legacy=await request.get('https://warmrelay.onrender.com/',{maxRedirects:0})
    expect(legacy.status()).toBe(302)
    expect(legacy.headers().location).toBe('https://warmrelay.vercel.app/')
    expect(health.headers()['cache-control']).toContain('no-store')
    console.log('Render redirects to',legacy.headers().location,'and API caching is disabled')
  }
  const path='/api/v1/dashboard'
  expect((await request.get(path)).status()).toEqual(401)
  const open=async()=> (await (await request.post('/api/v1/session',{headers:{'X-Rehearsal':'start'}})).json()).key
  const token=await open()
  const headers={'X-Rehearsal':token,'X-Demo-Role':'COORDINATOR'}
  const get=async()=> (await request.get(path,{headers})).json()
  const initial=await get()
  expect(initial.plans.recommended.supplied).toEqual(16)
  expect(initial.plans.recommended.urgentUnits).toBeGreaterThan(initial.plans.first.urgentUnits)
  console.log('High exposure units, priority vs FIFO',initial.plans.recommended.urgentUnits,initial.plans.first.urgentUnits)
  const denied=await request.post('/api/v1/receive',{headers:{...headers,'X-Demo-Role':'VOLUNTEER','Idempotency-Key':'denytest1'},form:{quantity:4,item:'blanket'}})
  expect(denied.status()).toBe(403)
  await page.goto('/')
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.getByText('Open dispatch desk').click()
  await button('Allocation').click()
  await button('Approve 16 units').click()
  await expect(button('Open volunteer board')).toBeEnabled()
  expect((await get()).plans.recommended.supplied).toBe(16)
  await page.setViewportSize({width:375,height:812})
  await button('Open volunteer board').click()
  await page.getByLabel('Register capacity quantity').fill('20')
  await button('Register capacity').click()
  await button('Claim').first().click()
  await button('Pick up').click()
  await expect(page.getByText('In transit',{exact:true})).toBeVisible()
  await button('Confirm delivery').click()
  await expect(page.getByText('Delivered',{exact:true})).toBeVisible()
  await expect(button('Continue deliveries')).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  // Verify the UI mutation against the origin, independently of Vercel's proxy.
  const deskKey=await page.evaluate(()=>sessionStorage.getItem('desk'))
  expect(Boolean(deskKey)).toBe(true)
  const origin=process.env.LIVE==='yes'?'https://warmrelay.onrender.com':''
  const readOrigin=()=>request.get(origin+path,{headers:{...headers,'X-Rehearsal':deskKey},maxRedirects:0})
  const response=await readOrigin()
  expect(response.status()).toBe(200)
  const state=await response.json()
  const delivered=Object.entries(state.assignments).filter(([,j])=>j.status==='DELIVERED')
  expect(delivered).toHaveLength(1)
  const [jobId,job]=delivered[0]
  const sum=(rows,field)=>Object.values(rows).reduce((n,r)=>n+r[field],0)
  expect(job.quantity).toBeGreaterThan(0)
  expect(sum(state.inventory,'delivered')).toBe(job.quantity)
  expect(sum(state.requests,'delivered')).toBe(job.quantity)
  expect(sum(state.inventory,'reserved')).toBe(16-job.quantity)
  expect(state.audit.filter(e=>e.id===jobId).map(e=>e.action)).toEqual(['reserve','claim','pickup','deliver'])
  await page.reload()
  await expect(page.getByRole('region',{name:'Dispatch summary'})).toContainText(job.quantity+' delivered')
  console.log('Verified origin and page reload:',origin||'local',job.quantity,'delivered,',16-job.quantity,'reserved, all four audit events present')
  const summary=page.getByRole('region',{name:'Dispatch summary'})
  const finishNext=async(total)=>{
    if(total===28)await button('Open volunteer board').click()
    else await page.getByLabel('Demo role').selectOption('VOLUNTEER')
    await button('Active').click()
    await button('Claim').click()
    await button('Pick up').click()
    await button('Confirm delivery').click()
    await expect(page.getByRole('status')).toContainText('Delivery confirmed')
    await page.reload()
    await expect(summary).toContainText(total+' delivered')
  }
  await finishNext(16)
  await expect(summary).toContainText('12 unfilled')
  const reconcile=async(total,count)=>{
    const result=await readOrigin()
    expect(result.status()).toBe(200)
    const board=await result.json()
    expect(Object.keys(board.assignments)).toHaveLength(count)
    for(const [id,transfer] of Object.entries(board.assignments)){
      expect(transfer.status).toBe('DELIVERED')
      expect(board.audit.filter(e=>e.id===id).map(e=>e.action)).toEqual(['reserve','claim','pickup','deliver'])
    }
    for(const field of ['available','reserved','transit'])expect(sum(board.inventory,field)).toBe(0)
    expect(sum(board.inventory,'delivered')).toBe(total)
    const receipts=Object.fromEntries(Object.values(board.requests).map(r=>[r.shelter,r.delivered]))
    expect(receipts).toEqual({'Night Haven':12,'River House':total-12})
    console.log('Reconciled',count,'deliveries',receipts,'outstanding',28-total)
  }
  await reconcile(16,2)
  await button('Stock').click()
  await page.getByLabel('Receive quantity').fill('12')
  await button('Receive').click()
  await expect(page.getByRole('status')).toContainText('Stock received')
  await button('Allocation').click()
  await button('Approve 12 units').click()
  await expect(button('Open volunteer board')).toBeEnabled()
  await finishNext(28)
  await expect(summary).toContainText('All requests covered')
  await reconcile(28,3)
  page.once('dialog',d=>d.accept())
  const reset=page.waitForResponse(r=>r.url().endsWith('/api/v1/reset')&&r.request().method()==='POST')
  const fresh=page.waitForResponse(r=>r.url().endsWith('/api/v1/session')&&r.request().method()==='POST')
  await button('Reset demo').click()
  expect((await reset).status()).toBe(200)
  expect((await fresh).status()).toBe(201)
  await expect(page.getByRole('region',{name:'Dispatch summary'})).toContainText('16 units ready to allocate')
  await expect(button('Allocation')).toBeVisible()
  await button('Allocation').click()
  await expect(button('Approve 16 units')).toBeEnabled()
  expect((await readOrigin()).status()).toBe(401)
  await request.post('/api/v1/reset',{headers})
  expect((await request.get(path,{headers})).status()).toBe(401)
  console.log('PASS authorization, session isolation, allocation, claim, pickup, delivery, reset')
})

test('automated accessibility review of main views',async({page})=>{
  test.skip(!process.env.AXE_PATH,'Use AXE_PATH to select the installed scanner')
  await page.addInitScript({path:process.env.AXE_PATH})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('/')
  const scan=async label=>{
    const issues=await page.evaluate(async()=>{
      const result=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
      return result.violations.map(v=>[v.id,v.nodes.map(node=>node.target.join(' ')).slice(0,4)])
    })
    console.log('A11Y',label,JSON.stringify(issues))
    expect.soft(issues).toEqual([])
  }
  await scan('landing')
  await page.getByText('Open dispatch desk').click()
  await expect(page.getByRole('heading',{name:'Operations desk'})).toBeVisible()
  for(const name of ['Dispatch','Allocation','Stock','Network','Activity']){
    await page.getByRole('button',{name,exact:true}).click()
    await scan(name)
  }
  await page.setViewportSize({width:375,height:812})
  for(const role of ['SHELTER','VOLUNTEER']){
    await page.getByLabel('Demo role').selectOption(role)
    await expect(page.getByRole('heading',{name:role==='SHELTER'?'Shelter requests':'Delivery board'})).toBeVisible()
    await scan(role)
  }
})

test('a volunteer can correct capacity without releasing the load',async({page})=>{
  await page.setViewportSize({width:360,height:780})
  await page.goto('/#desk')
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('Allocation').click()
  await button('Approve 16 units').click()
  await button('Open volunteer board').click()
  await page.getByLabel('Register capacity quantity').fill('1')
  await button('Register capacity').click()
  await expect(button('Claim')).toHaveCount(0)
  const change=async n=>{
    await page.getByText('Change capacity',{exact:true}).click()
    await page.getByLabel('Save capacity quantity').fill(String(n))
    await button('Save capacity').click()
  }
  await change(20)
  await expect(button('Claim')).toHaveCount(2)
  await button('Claim').first().click()
  await expect(button('Pick up')).toBeVisible()
  await change(1)
  await expect(page.getByRole('alert')).toContainText('below your current load')
  await expect(button('Pick up')).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})

test('an expired desk cannot replay approval on a replacement desk',async({page})=>{
  let sessions=0,approvals=0
  page.on('request',r=>{if(r.url().endsWith('/api/v1/session'))sessions++})
  await page.goto('/#desk')
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('Allocation').click()
  await page.route('**/api/v1/approve',route=>{
    approvals++
    return route.fulfill({status:401,json:{error:'Demo expired'}})
  })
  await button('Approve 16 units').click()
  await expect(page.getByRole('alert')).toContainText('Practice session expired')
  await expect(button('Approve 16 units')).toHaveCount(0)
  expect(sessions).toBe(1)
  await button('Start fresh desk').click()
  await expect(page.getByRole('region',{name:'Dispatch summary'})).toContainText('16 units ready to allocate')
  expect(sessions).toBe(2)
  expect(approvals).toBe(1)
})

test('compare exposure coverage and preserve manual allocation',async({page})=>{
  await page.goto('/#desk')
  await page.getByRole('button',{name:/New request/}).click()
  await page.getByLabel('Shelter name').fill('Winter Stop')
  await page.getByLabel('Exposure',{exact:true}).selectOption('3')
  await page.getByLabel('Add request quantity').fill('40')
  await page.getByRole('button',{name:'Add request',exact:true}).click()
  await page.getByRole('button',{name:'Allocation',exact:true}).click()
  await expect(page.getByRole('region',{name:'Allocation tradeoff'})).toHaveCount(0)
})

test('retry a lost donation confirmation without double counting stock',async({page})=>{
  await page.goto('/#desk')
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('Stock').click()
  await page.getByLabel('Receive quantity').fill('7')
  await page.route('**/api/v1/receive',async route=>{
    const committed=await route.fetch()
    expect(committed.status()).toBe(200)
    await route.abort()
  },{times:1})
  await button('Receive').click()
  await expect(page.getByRole('alert')).toContainText('Connection interrupted')
  await button('Receive').click()
  await expect(page.getByRole('status')).toContainText('Stock received')
  await button('Dispatch').click()
  await expect(page.getByRole('region',{name:'Dispatch summary'})).toContainText('23 units ready to allocate')
})


test('watch the walkthrough from the live landing page, then enter the desk',async({page,request})=>{
  test.skip(process.env.LIVE!=='yes','Vercel hosts the video')
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  await page.getByRole('link',{name:/Watch demo/}).click()
  await expect(page).toHaveURL('https://warmrelay.vercel.app/demo.html')
  const video=page.locator('video')
  await expect(video).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await video.evaluate(async el=>{
    el.muted=true
    el.textTracks[0].mode='showing'
    await el.play()
  })
  await expect.poll(()=>video.evaluate(el=>el.currentTime)).toBeGreaterThan(0.25)
  await expect.poll(()=>video.evaluate(el=>el.textTracks[0].cues?.length)).toBe(46)
  expect(await video.evaluate(el=>el.duration)).toBeCloseTo(123,1)
  await video.evaluate(el=>{el.currentTime=121})
  await expect.poll(()=>video.evaluate(el=>el.ended)).toBe(true)
  const mp4=await request.get('/WarmRelay-Judging.mp4')
  expect(mp4.ok()).toBeTruthy()
  expect(mp4.headers()['content-type']).toContain('video/mp4')
  const {readFileSync}=await import('node:fs')
  expect((await mp4.body()).equals(readFileSync('public/WarmRelay-Judging.mp4'))).toBe(true)
  await page.getByRole('link',{name:/Open dispatch desk/}).click()
  await expect(page.getByRole('region',{name:'Dispatch summary'})).toContainText('16 units ready to allocate',{timeout:95000})
  console.log('PASS mobile video playback, 46 captions, seek to end, exact MP4 download and desk entry')
})

test('recover a delivery through reassignment, partial receipt and physical return',async({page,request})=>{
  await page.goto('/#desk')
  const button=name=>page.getByRole('button',{name,exact:true})
  const role=page.getByLabel('Demo role')
  await button('Allocation').click()
  await button('Approve 16 units').click()
  await button('Open volunteer board').click()
  await page.getByLabel('Register capacity quantity').fill('20')
  await button('Register capacity').click()
  await button('Claim').first().click()
  await expect(button('Pick up')).toBeVisible()
  await role.selectOption('COORDINATOR')
  page.once('dialog',d=>d.accept())
  await button('Reassign volunteer').click()
  await expect(page.getByRole('status')).toContainText('Assignment reopened')
  await role.selectOption('VOLUNTEER')
  await button('Claim').first().click()
  await button('Pick up').click()
  await expect(button('Confirm delivery')).toBeVisible()
  await page.locator('summary').filter({hasText:'Record partial delivery'}).click()
  await page.getByLabel(/Record partial delivery quantity/).fill('1')
  await button('Record partial delivery').click()
  await expect(page.getByRole('status')).toContainText('Partial delivery recorded')
  await role.selectOption('COORDINATOR')
  page.once('dialog',d=>d.accept())
  await button('Confirm physical return').click()
  await expect(page.getByRole('status')).toContainText('Physical return reconciled')
  const key=await page.evaluate(()=>sessionStorage.getItem('desk'))
  const response=await request.get('/api/v1/dashboard',{headers:{'X-Rehearsal':key,'X-Demo-Role':'COORDINATOR'}})
  expect(response.ok()).toBeTruthy()
  const board=await response.json()
  const sum=field=>Object.values(board.inventory).reduce((n,s)=>n+s[field],0)
  expect(sum('delivered')).toBe(1)
  expect(sum('transit')).toBe(0)
  expect(sum('available')).toBeGreaterThan(0)
  expect(sum('available')+sum('reserved')+sum('transit')+sum('delivered')).toBe(16)
  expect(board.audit.map(e=>e.action)).toEqual(expect.arrayContaining(['reopen','partial','return']))
  console.log('PASS browser recovery and stock reconciliation')
})

test('local security limits reject excessive requests and invalid health methods',async({request})=>{
  test.skip(process.env.LIVE==='yes','Resource limit tests run only on isolated CI')
  expect((await request.post('/api/v1/health')).status()).toBe(405)
  const session=await request.post('/api/v1/session',{headers:{'X-Rehearsal':'start'}})
  expect(session.status()).toBe(201)
  const headers={'X-Rehearsal':(await session.json()).key,'X-Demo-Role':'COORDINATOR'}
  for(let i=0;i<120;i++)expect((await request.get('/api/v1/dashboard',{headers})).status()).toBe(200)
  const limited=await request.get('/api/v1/dashboard',{headers})
  expect(limited.status()).toBe(429)
  expect(limited.headers()['retry-after']).toBe('60')
  const other=await request.post('/api/v1/session',{headers:{'X-Rehearsal':'start'}})
  expect(other.status()).toBe(201)
  expect((await request.get('/api/v1/dashboard',{headers:{...headers,'X-Rehearsal':(await other.json()).key}})).status()).toBe(200)
})


test('oversized request body is rejected without mutating the desk',async({request})=>{
  test.skip(process.env.LIVE==='yes','Resource limit tests run only on isolated CI')
  const session=await request.post('/api/v1/session',{headers:{'X-Rehearsal':'start'}})
  expect(session.status()).toBe(201)
  const headers={'X-Rehearsal':(await session.json()).key,'X-Demo-Role':'COORDINATOR'}
  const before=await request.get('/api/v1/dashboard',{headers})
  expect(before.ok()).toBeTruthy()
  const rejected=await request.post('/api/v1/receive',{headers,data:'x'.repeat(2049)})
  expect(rejected.status()).toBe(413)
  const after=await request.get('/api/v1/dashboard',{headers})
  expect(after.ok()).toBeTruthy()
  expect((await after.json()).inventory).toEqual((await before.json()).inventory)
})


test('landing evidence and interactive delivery story fit desktop and mobile',async({page})=>{
  for(const width of [320,375,768,1440]){
    await page.setViewportSize({width,height:900})
    await page.goto('/')
    const evidence=page.getByRole('region',{name:'Put the highest exposure first.'})
    await expect(evidence).toContainText('85.90%')
    await expect(evidence).toContainText('67.48%')
    await expect(evidence).toContainText('10,000')
    await expect(evidence).toContainText('not measured field outcomes')
    await page.getByRole('button',{name:'02 Reserve'}).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button',{name:'02 Reserve'})).toHaveAttribute('aria-pressed','true')
    await expect(page.getByText('Eight set aside for tonight')).toBeVisible()
    await page.getByRole('button',{name:'03 Deliver'}).click()
    await expect(page.getByText('One volunteer takes the load')).toBeVisible()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})


test('role workspaces expose guidance and fit narrow and wide screens',async({page})=>{
  await page.setViewportSize({width:375,height:812})
  await page.goto('/#desk')
  const role=page.getByLabel('Demo role')
  for(const [value,heading,guidance] of [['COORDINATOR','Operations desk','Track urgent shelter demand'],['SHELTER','Shelter requests','Submit supply needs'],['VOLUNTEER','Delivery board','Register carrying capacity']]){
    await role.selectOption(value)
    await expect(page.getByRole('heading',{name:heading,exact:true})).toBeVisible({timeout:100000})
    await expect(page.locator('.workspace-context')).toContainText(guidance)
    for(const width of [375,1440]){
      await page.setViewportSize({width,height:900})
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.getByRole('button',{name:'Refresh ↻'}).focus()
      await expect(page.getByRole('button',{name:'Refresh ↻'})).toBeFocused()
    }
  }
})


test('capture current product and role screenshots',async({page},testInfo)=>{
  await page.setViewportSize({width:1440,height:1000})
  await page.goto('/')
  await expect(page.getByRole('region',{name:'Put the highest exposure first.'})).toBeVisible()
  await testInfo.attach('landing-desktop',{body:await page.screenshot({path:process.env.PUBLISH_SCREENSHOTS?'../docs/current-home.png':undefined,fullPage:true,animations:'disabled'}),contentType:'image/png'})
  await page.goto('/#desk')
  for(const [role,title] of [['COORDINATOR','Operations desk'],['SHELTER','Shelter requests'],['VOLUNTEER','Delivery board']]){
    await page.getByLabel('Demo role').selectOption(role)
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible({timeout:100000})
    await page.setViewportSize({width:role==='VOLUNTEER'?375:1440,height:900})
    await testInfo.attach(role.toLowerCase(),{body:await page.screenshot({path:process.env.PUBLISH_SCREENSHOTS?'../docs/current-'+role.toLowerCase()+'.png':undefined,fullPage:true,animations:'disabled'}),contentType:'image/png'})
  }
})


test('untrusted forwarding headers cannot bypass local desk admission quota',async({request})=>{
  test.skip(process.env.LIVE==='yes','Avoid evicting other users on shared production proxy')
  const keys=[]
  for(let i=0;i<11;i++){
    const response=await request.post('/api/v1/session',{headers:{'X-Rehearsal':'start','X-Forwarded-For':'192.0.2.'+(i+1)}})
    expect(response.status()).toBe(201)
    keys.push((await response.json()).key)
  }
  const headers=key=>({'X-Rehearsal':key,'X-Demo-Role':'COORDINATOR'})
  // Admission timestamps have second resolution; ties need not evict the first key.
  const statuses=[]
  for(const key of keys)statuses.push((await request.get('/api/v1/dashboard',{headers:headers(key)})).status())
  expect(statuses.every(status=>status===200||status===401)).toBeTruthy()
  expect(statuses.filter(status=>status===200).length).toBeLessThanOrEqual(10)
  expect(statuses).toContain(200)
  for(const key of keys)await request.post('/api/v1/reset',{headers:headers(key)})
})
