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
  await expect(button('Approve 0 units')).toBeDisabled()
  expect((await get()).plans.recommended.supplied).toBe(16)
  await page.setViewportSize({width:375,height:812})
  await page.getByLabel('Demo role').selectOption('VOLUNTEER')
  await page.getByLabel('Register capacity quantity').fill('20')
  await button('Register capacity').click()
  await button('Claim').first().click()
  await button('Pick up').click()
  await expect(page.getByText('In transit',{exact:true})).toBeVisible()
  await button('Confirm delivery').click()
  await expect(page.getByText('Delivered',{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  page.once('dialog',d=>d.accept())
  await button('Reset demo').click()
  await expect(button('Allocation')).toBeVisible()
  await button('Allocation').click()
  await expect(button('Approve 16 units')).toBeEnabled()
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
