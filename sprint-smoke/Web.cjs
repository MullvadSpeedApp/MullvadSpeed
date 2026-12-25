const {chromium}=require('node:module').createRequire(require('node:path').resolve(__dirname,'../Web/package.json'))('playwright')
const fs=require('fs'), assert=require('assert')
process.chdir(require('node:path').resolve(__dirname,'..'))
const html=fs.readFileSync('Web/dist/index.html','utf8')
const cities=JSON.parse(fs.readFileSync('sprint-smoke/relay-cities.json','utf8').replace(/^\uFEFF/,'')).map(c=>({name:({tyo:'东京',osa:'大阪',sin:'新加坡',par:'巴黎',mnl:'马尼拉',bkk:'曼谷'})[c.CityCode]||c.City, key:c.CountryCode+'-'+c.CityCode, country:c.Country, code:c.CityCode.toUpperCase(),lat:c.Latitude,lon:c.Longitude,count:c.Count}))
const output='output/playwright/'
fs.mkdirSync(output,{recursive:true})
const time=mins=>new Date(2026,6,2,16,28-mins).toISOString()
const speeds=[732.8,628.1,815.4,702.7,784.9,656.2,784.1,628.5,502.3,708.8,496.4,412.8,289.4,376.5,227.1,265.5,123.1,356.2]
const relays=speeds.map((n,i)=>({host:'xa-tyo-wg-'+String(i+1).padStart(3,'0'),provider:['Pacific','Northern','Aurora'][i%3],owned:i%2===0,history:Array.from({length:14},(_,j)=>({at:time(12+j*17),deep:j%2===0,valid:true,sameNetwork:true,meanMbps:n*(j?1+Math.sin(j*1.8)*.11+Math.cos(j)*.07:1),p10Mbps:n*.86,uploadMbps:n*.36,ping:{medianMs:48+i,sent:3,received:3}}))}))
const v={type:'snapshot',extended:true,settings:{mode:1,approval:true,intervalHours:6,improvementPercent:20,cooldownMinutes:90,budgetMiB:1536,maxCandidates:5,downloadWeight:75,stabilityWeight:20,uploadWeight:5,pingWeight:0,pinnedHostname:''},version:'2026.1',cities,active:cities[0].key,relays,node:relays[0].host,state:'已连接',downMbps:486.2,upMbps:38.5,totalBytes:1883461412,windowBytes:226000000,lastRun:time(12),nextRun:null,busy:false,compatible:true,checking:false,recoveryPending:false,message:'已完成东京节点测速',automationStatus:'手动模式，按需测速',rankings:relays.map((r,i)=>({node:r.host,provider:r.provider,score:97-i*3.3,downMbps:speeds[i],p10Mbps:speeds[i]*.86,upMbps:68.5,ping:r.history[0].ping,at:time(i*8)})),history:relays.flatMap(r=>r.history.map(d=>({node:r.host,at:d.at,downMbps:d.meanMbps,p10Mbps:d.p10Mbps,upMbps:d.uploadMbps}))),logs:[{at:time(12),kind:'测速',message:'已完成东京节点测速'},{at:time(24),kind:'切换',message:'已恢复至 xa-tyo-wg-001'}]}
const round={running:true,at:time(2),total:18,pingWeight:0,rows:relays.slice(0,8).map((r,i)=>({hostname:r.host,mbps:speeds[i],status:'完成',ping:r.history[0].ping}))}
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--no-first-run','--enable-unsafe-swiftshader','--disable-component-update']})
 let failures=[]
 const sizes=[[1120,760,1],[900,626,1.25],[1104,721,1.5],[768,530,1.75],[500,454,2],[620,766,1.5],[1600,900,1],[850,492,1.25]]
 try{
 for(const [width,height,scale] of sizes){
 const id=width+'-'+scale
 const c=await browser.newContext({viewport:{width,height},deviceScaleFactor:scale,reducedMotion:width===850?'reduce':'no-preference',serviceWorkers:'block'})
 await c.route('**/*',route=>{if(route.request().url()==='https://mullvadspeed.invalid/index.html')return route.fulfill({status:200,contentType:'text/html;charset=UTF-8',headers:{'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data:; worker-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"},body:html}); failures.push([id,route.request().resourceType()]);return route.abort()})
 const page=await c.newPage();page.setDefaultTimeout(12000)
 page.on('pageerror',e=>{console.log('ERROR',e.message);failures.push(e.message)})
 page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',m.text().slice(0,240))})
 await page.addInitScript(initial=>{
   let listener;window.packets=[];window.snap=initial;window.testUpdate=d=>{Object.assign(snap,d);listener({data:structuredClone(snap)})}
   Object.defineProperty(window.chrome,'webview',{value:{addEventListener(type,f){listener=f},removeEventListener(){},postMessage(text){
    let o=JSON.parse(text);packets.push(o)
    if(o.type==='ready')testUpdate({})
    if(o.type==='city')testUpdate({city:o.key||null})
    if(o.type==='failed')console.error('Guarded renderer failed')
   }}})

 },{...v,extended:width!==900})
 await page.goto('https://mullvadspeed.invalid/index.html')
 // Keep animation time natural in the document and feed sample timestamps separately.
 await page.evaluate(()=>{let orig=Date.now,offset=-22200;Date.now=()=>orig()+offset
   for(let i=0;i<23;i++){offset+=900;testUpdate({downMbps:427+Math.sin(i*1.17)*75+Math.cos(i*3.21)*39+i*3,upMbps:33+5*Math.sin(.56*i)+3*Math.cos(.9*i)+Math.sin(i*3.32)*6})}
   offset+=900;testUpdate({downMbps:486.2,upMbps:38.5});Date.now=orig
 })
 const wait=async sel=>{try {await page.waitForSelector(sel)} catch(e){console.log(await page.evaluate(()=>[packets,document.body.innerText.slice(0,240)]));throw e}await page.waitForTimeout(680)}
 const inspect=async(name,sel,pic=true)=>{
   await wait(sel)
   const bad=await page.evaluate(()=>[...document.querySelectorAll('header,main,.page,.home,.summary,.rate,.digits,.city,.cityMain,.relayList,.relay,.detail,.toolbar,.ms-tools,.mst-content,.mst-form,.mst-fields,.mst-panel,.mst-heading,.mst-row,.mst-actions,.overviewFoot,.cityTop')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+3).map(e=>[e.className,e.clientWidth,e.scrollWidth]).slice(0,3))
   if(bad.length)failures.push([id,name,bad])
   if(pic)await page.screenshot({path:output+name+'-'+id+'.png',scale:'css',timeout:9000})
 }
 await inspect('home','[data-home]')
 assert(await page.locator('.connection.ok').count())
 assert(await page.locator('.primary').evaluate(el=>getComputedStyle(el).backgroundImage.includes('gradient')))
 await page.locator('[data-city]').first().click()
 await inspect('city','[data-host]',width===1120||width===500||width===900)
 await page.locator('[data-host]').first().click()
 await page.evaluate(r=>testUpdate({round:r,busy:true,message:'正在测速 · xa-tyo-wg-009'}),round)
 await inspect('progress','.progress',width===1120||width===768)
 await page.evaluate(()=>testUpdate({busy:false,round:null,message:'已完成东京节点测速',settings:{...snap.settings,pinnedHostname:'xa-tyo-wg-003'}}))
 await inspect('pin','.detail',width===1120)
 await page.locator('[data-back]').click();await wait('[data-home]')
 for(const key of ['ranking','logs','settings']){
   await page.locator('[data-nav="'+key+'"]').click()
   await inspect(key,'.ms-tools',width===1120||width===500||width===900)
   if (key==='settings' && width===1120){
     await page.setViewportSize({width:1120,height:955});await page.waitForTimeout(300)
     await page.screenshot({path:output+'weights.png',scale:'css'});await page.setViewportSize({width,height})
   }
 }
 if(width===1120) {
  await page.locator('[data-nav="home"]').click();await wait('[data-home]')
  await page.evaluate(()=>testUpdate({recoveryPending:true,busy:true}))
  await wait('text=停止任务')
  await page.evaluate(()=>testUpdate({recoveryPending:true,busy:false}));await wait('text=只读核验恢复记录')
  await page.getByText('只读核验恢复记录',{exact:true}).click()
  await page.evaluate(()=>testUpdate({recoveryPending:false,busy:false,settings:{...snap.settings,pinnedHostname:'',mode:0,approval:false}}))
  await page.getByText('选择优选模式',{exact:true}).click();await wait('.ms-tools')
  await page.locator('[data-nav="home"]').click();await wait('[data-home]')
  await page.locator('.browse').click();await page.locator('.finder input').fill('TYO');await page.locator('.finder section button').first().click();await wait('[data-detail]')
 }
 const packets=await page.evaluate(()=>packets.map(x=>x.type))
 assert(packets.every(t=>['city','ready','verify'].includes(t)))
 console.log('checked',id,packets.join('/'),JSON.stringify(failures.slice(-1)))
 await c.close()
 }
 }finally{await browser.close()}
 fs.writeFileSync(output+'scaling.json',JSON.stringify({sizes,failures},null,2));assert.deepStrictEqual(failures,[])
}
run().catch(e=>{console.error(e);process.exitCode=1})
