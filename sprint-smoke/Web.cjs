const {chromium}=require('node:module').createRequire(require('node:path').resolve(__dirname,'../Web/package.json'))('playwright')
const fs=require('fs'), assert=require('assert')
process.chdir(require('node:path').resolve(__dirname,'..'))
const html=fs.readFileSync('Web/dist/index.html','utf8')
const cities=JSON.parse(fs.readFileSync('sprint-smoke/relay-cities.json','utf8').replace(/^\uFEFF/,'')).map(c=>({name:({tyo:'东京',osa:'大阪',sin:'新加坡',par:'巴黎',mnl:'马尼拉',bkk:'曼谷'})[c.CityCode]||c.City, key:c.CountryCode+'-'+c.CityCode, country:c.Country, code:c.CityCode.toUpperCase(),lat:c.Latitude,lon:c.Longitude,count:c.Count}))
cities.sort((a,b)=>Number(b.code==='TYO')-Number(a.code==='TYO'))
cities[0].country='日本'
const scheme=process.argv[2]==='dark'?'dark':'light'
const output='output/playwright/'+scheme+'/'
fs.mkdirSync(output,{recursive:true})
const time=mins=>new Date(2026,6,2,16,28-mins).toISOString()
const speeds=[732.8,628.1,815.4,702.7,784.9,656.2,784.1,628.5,502.3,708.8,496.4,412.8,289.4,376.5,227.1,265.5,123.1,356.2]
const relays=speeds.map((n,i)=>({host:'xa-tyo-wg-'+String(i+1).padStart(3,'0'),provider:['Pacific','Northern','Aurora'][i%3],owned:i%2===0,history:Array.from({length:14},(_,j)=>({at:time(12+j*17),deep:j%2===0,valid:true,sameNetwork:true,meanMbps:n*(j?1+Math.sin(j*1.8)*.11+Math.cos(j)*.07:1),p10Mbps:n*.86,uploadMbps:n*.36,ping:{medianMs:48+i,sent:3,received:3}}))}))
const v={type:'snapshot',extended:true,settings:{mode:1,approval:true,intervalHours:6,improvementPercent:20,cooldownMinutes:90,budgetMiB:1536,maxCandidates:5,downloadWeight:75,stabilityWeight:20,uploadWeight:5,pingWeight:0,pinnedHostname:''},version:'2026.5',cities,active:cities[0].key,relays,node:relays[0].host,state:'已连接',downMbps:486.2,upMbps:38.5,totalBytes:1883461412,windowBytes:226000000,lastRun:time(12),nextRun:null,busy:false,compatible:true,checking:false,recoveryPending:false,message:'已完成东京节点测速',automationStatus:'手动模式，按需测速',rankings:relays.map((r,i)=>({node:r.host,provider:r.provider,score:97-i*3.3,downMbps:speeds[i],p10Mbps:speeds[i]*.86,upMbps:68.5,ping:r.history[0].ping,at:time(i*8)})),history:relays.flatMap(r=>r.history.map(d=>({node:r.host,at:d.at,downMbps:d.meanMbps,p10Mbps:d.p10Mbps,upMbps:d.uploadMbps}))),logs:[{at:time(12),kind:'测速',message:'已完成东京节点测速'},{at:time(24),kind:'切换',message:'已恢复至 xa-tyo-wg-001'}]}
const round={running:true,at:time(2),total:18,pingWeight:0,rows:relays.slice(0,8).map((r,i)=>({hostname:r.host,mbps:speeds[i],status:'完成',ping:r.history[0].ping}))}
async function checkWeights(){
 const {allocateWeights,weightBounds}=await import('../Web/weights.mjs')
 let cases=0
 function check(start,index,value){
   const out=allocateWeights(start,index,value)
   if(out[index]!==value||out.length!==start.length||out.reduce((a,b)=>a+b,0)!==100||
       !out.every(n=>Number.isInteger(n)&&n>=0)||!out[0]&&!out[3])
     throw Error('bad weights '+JSON.stringify({start,index,value,out}))
   const total=100-start[index]
   if(total)for(let i=0;i<start.length;i++){
     if(i!==index && Math.abs(out[i]*total-start[i]*(100-value))>total)
       throw Error('wrong proportion '+JSON.stringify({start,index,value,out}))
   }
   cases++
 }
 for(let d=1;d<=100;d++)for(let s=0;s<=100-d;s++){
   const start=[d,s,100-d-s]
   for(let i=0;i<3;i++){
     const [min,max]=weightBounds(start,i)
     for(let value=min;value<=max;value++)check(start,i,value)
   }
 }
 assert.deepStrictEqual(allocateWeights([100,0,0],0,75),[75,20,5])
 assert.deepStrictEqual(allocateWeights([50,25,25],0,49),[49,26,25])
 assert.deepStrictEqual(allocateWeights([1,0,99],1,98),[1,98,1])
 for(const start of [[0,0,0,100],[75,20,5,0],[55,20,5,20],[0,50,49,1],[1,98,0,1]]){
   for(let i=0;i<4;i++){
     const [min,max]=weightBounds(start,i)
     for(let value=min;value<=max;value++)check(start,i,value)
   }
 }
 console.log('allocation checks passed',cases)
}
async function run(){
 if(scheme==='light')await checkWeights()
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--no-first-run','--enable-unsafe-swiftshader','--disable-component-update']})
 const failures=[]
 const sizes=process.argv[3]==='quick'?[[1120,760,1],[500,454,2]]:[[1120,760,1],[900,626,1.25],[1104,721,1.5],[768,530,1.75],[500,454,2],[620,766,1.5],[1600,900,1],[850,492,1.25]]
 try{
 for(const [width,height,scale] of sizes){
 const id=width+'-'+scale
 const c=await browser.newContext({offline:true,colorScheme:scheme,viewport:{width,height},deviceScaleFactor:scale,reducedMotion:width===850?'reduce':'no-preference',serviceWorkers:'block'})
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
    if(o.type==='pin'){
      if(!snap.extended || (o.host!==''&&!snap.relays.some(r=>r.host===o.host)))throw Error('invalid pin')
      testUpdate({settings:{...snap.settings,pinnedHostname:o.host}})
    }
    if(o.type==='parameters'){
      clearTimeout(window.writeTimer)
      const settings=o.settings
      testUpdate({parameterDraft:settings,parameterFailure:''})
      if(settings){
        if(settings.downloadWeight+settings.stabilityWeight+settings.uploadWeight+(settings.pingWeight??0)!==100 ||
            (!settings.downloadWeight && !settings.pingWeight) || Object.values(settings).some(n=>!Number.isInteger(n)) ||
            Object.keys(settings).some(k=>['mode','approval','pinnedHostname'].includes(k)))
          throw Error('unsafe or invalid parameter update')
        window.writeTimer=setTimeout(()=>{
          testUpdate({settings:{...snap.settings,...settings},parameterDraft:null})
        },650)
      }
    }
    if(o.type==='appearance'){
      const mode=o.value,lightAt=o.lightAt||snap.lightAt,darkAt=o.darkAt||snap.darkAt
      if(mode==='schedule'&&(!lightAt||!darkAt||lightAt===darkAt))throw new Error('invalid time reached host')
      const noon='12:00', atNoon=lightAt<darkAt?noon<lightAt||noon>=darkAt:noon>=darkAt&&noon<lightAt
      testUpdate({appearance:mode,automaticAppearance:['system','schedule'].includes(mode)?mode:snap.automaticAppearance,
        lightAt,darkAt,dark:mode==='system'?null:mode==='schedule'?atNoon:mode==='dark'})
    }
    if(o.type==='failed')console.error('Guarded renderer failed')
   }}})

 },{...v,extended:true,helperVersion:'1.4.3',appearance:'system',automaticAppearance:'system',lightAt:'07:00',darkAt:'19:00'})
 await page.goto('https://mullvadspeed.invalid/index.html')
 // Keep animation time natural in the document and feed sample timestamps separately.
 await page.evaluate(()=>{let orig=Date.now,offset=-22200;Date.now=()=>orig()+offset
   for(let i=0;i<23;i++){offset+=900;testUpdate({downMbps:427+Math.sin(i*1.17)*75+Math.cos(i*3.21)*39+i*3,upMbps:33+5*Math.sin(.56*i)+3*Math.cos(.9*i)+Math.sin(i*3.32)*6})}
   offset+=900;testUpdate({downMbps:486.2,upMbps:38.5});Date.now=orig
 })
 const wait=async sel=>{try {await page.waitForSelector(sel)} catch(e){console.log(await page.evaluate(()=>[packets,document.body.innerText.slice(0,240)]));throw e}await page.waitForTimeout(760)}
 const inspect=async(name,sel,pic=true)=>{
   await wait(sel)
   const bad=await page.evaluate(()=>[...document.querySelectorAll('header,main,.page,.home,.summary,.summary .actions,.sweepStatus,.regions,.regionLaunch,.countrySweep,.rate,.digits,.city,.cityMain,.relayList,.relay,.detail,.toolbar,.ms-tools,.mst-content,.mst-form,.mst-fields,.mst-panel,.mst-heading,.mst-mode,.mst-group,.mst-item,.mst-about,.mst-advanced,.mst-weights,.mst-tracks,.mst-weight,.mst-field,.mst-issue,.mst-clocks,.mst-appearance,.mst-clocks label,.mst-row,.mst-actions,.overviewFoot,.cityTop')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+3).map(e=>[e.className,e.clientWidth,e.scrollWidth]).slice(0,3))
   if(bad.length)failures.push([id,name,bad])
   if(pic)await page.screenshot({path:output+name+'-'+id+'.png',scale:'css',timeout:9000})
 }
 await inspect('home','[data-home]')
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),scheme)
 if(width===1120){
  await page.evaluate(s=>testUpdate({dark:s!=='dark'}),scheme)
  await page.waitForFunction(s=>document.documentElement.dataset.theme!==s,scheme)
  await page.evaluate(()=>testUpdate({dark:null}))
  await page.waitForFunction(s=>document.documentElement.dataset.theme===s,scheme)
  await page.waitForTimeout(640)
 }
 assert(await page.locator('.connection.ok').count())
 assert(await page.locator('.primary').evaluate(el=>getComputedStyle(el).backgroundImage.includes('gradient')))
 // Explicit clicks only post requests. No status or connection change happens
 // until the fake desktop host delivers the next snapshot.
 const sweepStart=await page.evaluate(()=>packets.length)
 const sweep=page.getByRole('button',{name:'全量测速',exact:true})
 const quick=page.getByRole('button',{name:'一键测速并优选',exact:true})
 const stop=page.getByRole('button',{name:'停止任务',exact:true})
 const sweepInfo=page.locator('.sweepStatus')
 const meter=page.getByRole('progressbar',{name:'全量测速进度'})
 const snapshot=patch=>page.evaluate(p=>{
   testUpdate(p)
   return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))
 },patch)
 const sweepShot=async (name,selector)=>{
   const box=page.locator(selector)
   await box.scrollIntoViewIfNeeded()
   assert(await box.evaluate(el=>{
     const b=el.getBoundingClientRect()
     const footer=document.querySelector('.overviewFoot').getBoundingClientRect()
     return b.top>=-1&&b.bottom<=innerHeight+1&&b.bottom<=footer.top+1&&
       b.left>=-1&&b.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+2
   }),name+' bounds '+id)
   if([1120,500,900].includes(width))await inspect(name,selector)
 }
 assert.equal(await sweep.count(),1)
 assert.equal(await sweep.getAttribute('aria-haspopup'),'dialog')
 await sweepShot('sweep-action','.summary .actions')
 assert(await sweep.evaluate(el=>{
   const a=el.getBoundingClientRect(), b=document.querySelector('.summary .primary').getBoundingClientRect()
   return (a.left>=b.right||a.top>=b.bottom)&&[el,document.querySelector('.summary .primary')].every(button=>{
     const r=button.getBoundingClientRect()
     return button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
   })
 }),'sweep action overlaps another control '+id)
 await quick.click()
 await sweep.click()
 assert.equal(await sweepInfo.count(),0)
 assert.equal(await page.evaluate(()=>snap.busy),false)
 for(const patch of [
   {settings:{...v.settings,mode:0,approval:false}},
   {settings:{...v.settings,mode:1,approval:false}},
   {settings:{...v.settings,mode:2,approval:false}},
   {settings:{...v.settings,pinnedHostname:v.node}},
   {settings:v.settings,compatible:false},
   {compatible:true,recoveryPending:true},
   {checking:true}
 ]){
   await snapshot(patch)
   await sweep.waitFor({state:'detached'})
   assert.equal(await sweep.count()+await quick.count(),0)
 }
 await snapshot({checking:false,recoveryPending:false,settings:{...v.settings,mode:2},
   automationStatus:'空闲时按计划评估'})
 await quick.waitFor()
 assert.equal(await quick.count(),1)
 await sweep.click()
 const scan={stage:'quick',countryCode:'',running:true,total:608,completed:124,valid:117,skipped:7,node:'xa-tyo-wg-004',
   quickTotal:608,quickValid:117,leader:'',bestScore:null}
 const stageSnapshot=async (fullSweep,message)=>{
   await snapshot({fullSweep,busy:fullSweep.running,message})
   await page.waitForFunction(s=>{
     const el=document.querySelector('.sweepStatus')
     return el?.dataset.stage===s.stage&&el.innerText.includes('已中止')===(!s.running&&s.stage!=='done')&&
       el.innerText.includes(s.completed+' / '+s.total)&&el.innerText.includes('有效 '+s.valid+' · 跳过 '+s.skipped)
   },fullSweep)
   return sweepInfo.innerText()
 }
 const quickText=await stageSnapshot(scan,'正在进行双源下载测试')
 await meter.waitFor()
 assert.equal(await sweep.count()+await quick.count(),0)
 assert.equal(await stop.count(),1)
 assert.equal(await meter.getAttribute('aria-valuemax'),'608')
 assert.equal(await meter.getAttribute('aria-valuenow'),'124')
 for(const value of ['全球快测',scan.node,'下载均速前 10 名进入深测'])assert(quickText.includes(value),value)
 assert(!/最佳|评分| 分/.test(quickText))
 await sweepShot('sweep-quick','.sweepStatus')
 const deep={...scan,stage:'deep',total:10,completed:4,valid:3,skipped:1,quickValid:595,leader:'xa-tyo-wg-003',bestScore:84.7}
 const runningText=await stageSnapshot(deep,'正在进行持续下载测试')
 assert.equal(await meter.getAttribute('aria-valuemax'),'10')
 assert.equal(await meter.getAttribute('aria-valuenow'),'4')
 for(const value of ['前 10 深测','快测有效 595 / 608',deep.node,deep.leader,'84.7','有效 3','跳过 1'])assert(runningText.includes(value),value)
 await sweepShot('sweep-progress','.sweepStatus')
 await stop.click()
 const stopped=await stageSnapshot({...deep,running:false,valid:0,completed:1,leader:'',bestScore:null},'任务已停止')
 await meter.waitFor({state:'detached'})
 assert.equal(await meter.count()+await stop.count(),0)
 assert(stopped.includes('已中止')&&stopped.includes('暂无有效结果')&&!/已完成|最佳| 分/.test(stopped))
 const short=await stageSnapshot({...deep,total:4,quickValid:4,completed:0,valid:0,skipped:0,leader:'',bestScore:null},'仅四个节点入围')
 assert(short.includes('前 4 深测')&&!/最佳| 分/.test(short))
 const verify={...deep,stage:'verify',completed:10,valid:9,node:'',leader:'xa-tyo-wg-006',bestScore:89.2}
 const verifying=await stageSnapshot(verify,'正在核验出口')
 assert(verifying.includes('核验最佳节点')&&verifying.includes('待核验')&&!verifying.includes('已完成'))
 assert.equal(await meter.count(),0)
 const interrupted=await stageSnapshot({...verify,running:false},'连接核验未通过')
 assert(interrupted.includes('已中止')&&!/已完成|本轮最佳/.test(interrupted))
 const resultText=await stageSnapshot({...verify,stage:'done',running:false},'全量测速已完成')
 for(const value of ['全量测速已完成','快测有效 595 / 608','深测 10 / 10','有效 9','跳过 1','本轮最佳',verify.leader,'89.2'])assert(resultText.includes(value),value)
 assert(!resultText.includes(deep.node)&&!resultText.includes(deep.leader))
 await sweepShot('sweep-result','.sweepStatus')
 await snapshot({busy:true,message:'正在测速',fullSweep:null})
 await sweepInfo.waitFor({state:'detached'})
 assert.equal(await sweepInfo.count()+await sweep.count(),0)
 assert.equal(await stop.count(),1)
 await snapshot({busy:false,recoveryPending:true})
 await page.getByRole('button',{name:'只读核验恢复记录',exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'只读核验恢复记录'}).count(),1)
 assert.equal(await sweep.count(),0)
 await snapshot({recoveryPending:false,settings:v.settings,automationStatus:v.automationStatus,message:v.message})
 await sweep.waitFor()
 await page.locator('[data-home]').evaluate(el=>el.scrollTop=0)
 const sweepEnd=await page.evaluate(()=>packets.length)
 assert.deepStrictEqual(await page.evaluate(i=>packets.slice(i),sweepStart),
   [{type:'global'},{type:'sweep'},{type:'sweep'},{type:'cancel'}])
 console.log('sweep passed',id)
 // The desktop confirmation has no fake response here. Navigation and
 // dismissal must never emit a request, even when connection is allowed.
 const regionLaunch=page.locator('.regionLaunch[aria-label="选择国家或地区"]')
 const regions=page.locator('.regions.finder')
 const countrySearch=regions.locator('input[placeholder="搜索国家或地区"]')
 const country=cities[0].key.split('-')[0].toLowerCase()
 const members=cities.filter(c=>c.key.split('-')[0].toLowerCase()===country)
 const regionTarget=members.find(c=>c.key!==v.active)||members[0]
 const cityCode=regionTarget.key.split('-')[1].toLowerCase()
 const countryRow=regions.locator('[data-country="'+country+'"]')
 const countryConnect=regions.locator('.regionConnect')
 const countrySweep=regions.locator('.countrySweep')
 assert.equal(country,'jp')
 const cityConnect=regions.locator('[data-connect-city="'+regionTarget.key+'"]')
 const cityDetails=regions.locator('[data-open-city="'+regionTarget.key+'"]')
 const expectedRegions=[]
 const checkRegions=async()=>assert.deepStrictEqual(await page.evaluate(i=>packets.slice(i),sweepEnd),expectedRegions)
 for(const [mode,approval] of [[1,true],[2,true],[0,false],[1,false],[2,false]]){
   await snapshot({settings:{...v.settings,mode,approval}})
   await page.locator('.mode .m'+mode).waitFor({state:'attached'})
   await quick.waitFor({state:approval?'visible':'detached'})
   await regionLaunch.click()
   await countrySearch.waitFor()
   if(mode===1&&approval){
     await regions.scrollIntoViewIfNeeded()
     await inspect('region-list','.regions',[1120,900,500].includes(width))
     await countrySearch.fill('___no_country___')
     await countryRow.waitFor({state:'hidden'})
     await countrySearch.fill('')
   }
   await countryRow.click()
   await cityDetails.waitFor()
   const grouped=await regions.locator('[data-open-city]').evaluateAll(a=>a.map(e=>e.dataset.openCity).sort())
   assert.deepStrictEqual(grouped,members.map(c=>c.key).sort())
   await checkRegions()
   if(approval){
     await countryConnect.waitFor()
     await countrySweep.waitFor()
     assert(await countrySweep.isEnabled())
     assert.equal(await countrySweep.getAttribute('aria-haspopup'),'dialog')
     await cityConnect.waitFor()
     if(mode===1)await inspect('region-detail','.regions',[1120,900,500].includes(width))
     await countryConnect.click()
     expectedRegions.push({type:'region',country,city:''})
     await checkRegions()
     assert(await cityDetails.isVisible())
     await cityConnect.click()
     expectedRegions.push({type:'region',country,city:cityCode})
     await checkRegions()
     assert(await cityDetails.isVisible())
     await countrySweep.click()
     expectedRegions.push({type:'countrySweep',country:'jp'})
     await checkRegions()
     assert.equal(await page.evaluate(()=>snap.busy),false)
     assert.equal(await sweepInfo.count(),0)
   }else{
     for(const button of await regions.locator('.regionConnect,[data-connect-city],.countrySweep').all())
       assert(!await button.isVisible()||!await button.isEnabled(),'unexpected region permission '+id)
   }
   await page.keyboard.press('Escape')
   await cityDetails.waitFor({state:'hidden'})
   await countryRow.waitFor()
   await page.keyboard.press('Escape')
   await regions.waitFor({state:'detached'})
   await page.waitForFunction(()=>document.activeElement?.matches('.regionLaunch'))
   await checkRegions()
 }
 await snapshot({settings:v.settings})
 await quick.waitFor()
 await page.locator('[data-home]').evaluate(el=>el.scrollTop=0)
 await checkRegions()
 const regionEnd=await page.evaluate(()=>packets.length)
 console.log('region passed',id)
 // Only a desktop response starts a country round. Its own totals must
 // replace the global scope, including when fewer than ten relays qualify.
 const countryScan={...scan,countryCode:'jp',total:12,completed:5,valid:4,skipped:1,quickTotal:12,quickValid:4}
 const countryText=await stageSnapshot(countryScan,'正在进行双源下载测试')
 assert(countryText.includes('日本')&&countryText.includes('快测')&&!countryText.includes('全球快测'))
 assert(!/最佳|评分| 分/.test(countryText))
 const countryMeter=sweepInfo.getByRole('progressbar')
 assert.equal(await countryMeter.getAttribute('aria-valuemax'),'12')
 assert.equal(await countryMeter.getAttribute('aria-valuenow'),'5')
 assert.equal(await stop.count(),1)
 assert.equal(await sweep.count()+await quick.count(),0)
 await sweepShot('country-progress','.sweepStatus')
 const countryDeep={...deep,countryCode:'jp',total:8,quickTotal:12,quickValid:8}
 const deepText=await stageSnapshot(countryDeep,'正在深测入围节点')
 for(const part of ['日本','前 8 深测','快测有效 8 / 12',deep.leader])assert(deepText.includes(part),part)
 const countryResult=await stageSnapshot({...countryDeep,stage:'done',running:false,completed:8,valid:7},'本轮已完成')
 assert(countryResult.includes('日本')&&countryResult.includes('深测 8 / 8')&&countryResult.includes('本轮最佳'))
 await snapshot({fullSweep:null,busy:false,message:v.message})
 await sweepInfo.waitFor({state:'detached'})
 await page.locator('[data-home]').evaluate(el=>el.scrollTop=0)
 await checkRegions()
 console.log('country passed',id)
 const search=page.locator('.browse')
 await page.mouse.move(2,2)
 const launch=await search.boundingBox()
 const searchPanel=await page.locator('.placebar').boundingBox()
 const stateOfSearch=()=>search.evaluate(el=>{
   const css=getComputedStyle(el)
   return [css.backgroundColor,css.boxShadow,css.color,css.filter,css.transform,css.scale,el.getAnimations({subtree:true}).length]
 })
 const rest=await stateOfSearch()
 assert.equal(rest[6],0)
 for(let j=0;j<3;j++){
   await page.mouse.move(launch.x+launch.width/2,launch.y+launch.height/2)
   const hover=await stateOfSearch()
   assert.notDeepStrictEqual(hover,rest)
   if(j===0){
     await page.mouse.down()
     assert.notDeepStrictEqual(await stateOfSearch(),hover)
   }
   await page.mouse.move(2,2)
   if(!j)await page.mouse.up()
   assert.deepStrictEqual(await stateOfSearch(),rest)
   assert.deepStrictEqual(await search.boundingBox(),launch)
 }
 console.log('pointer reset passed',id)
 if(width===1120||width===500){
   await page.evaluate(()=>testUpdate({cities:snap.cities.map(c=>c.key===snap.active?{...c,name:'圣地亚哥－德孔波斯特拉'}:c),downMbps:10635.4,upMbps:2986.1}))
   await inspect('long','[data-home]')
   await page.evaluate(()=>testUpdate({cities:snap.cities.map(c=>c.key===snap.active?{...c,name:'东京'}:c),downMbps:486.2,upMbps:38.5}))
   const scene=page.locator('.ms-earth-marks')
   const bounds=await scene.boundingBox()
   const x=bounds.x+bounds.width*.5, y=bounds.y+bounds.height*.5
   await page.mouse.move(x,y)
   await page.mouse.down()
   await page.mouse.move(x+28,y+18,{steps:6})
   await page.mouse.up()
   assert(await scene.evaluate(el=>el.dataset.pointer==='true'&&getComputedStyle(el).outlineStyle==='none'))
   await page.keyboard.press('ArrowLeft')
   assert(await scene.evaluate(el=>!el.dataset.pointer&&getComputedStyle(el.parentElement.querySelector('.ms-earth-glass:not([hidden])')).outlineStyle==='solid'))
   await page.locator('[aria-label="放大"]').click()
   await page.waitForTimeout(260)
   await page.locator('[aria-label="定位当前出口"]').click()
   await page.waitForTimeout(880)
 }
 if([1120,500,850].includes(width)){
   const field=page.locator('.finder input'), tag=page.locator('.ms-earth-tag')
   const globe=page.locator('.ms-earth-glass:not([hidden])')
   const radius=()=>globe.evaluate(el=>parseFloat(el.style.width)/2)
   const initial=await radius()
   await page.keyboard.press('Control+k')
   await field.waitFor()
   const openBounds=await page.locator('.searchField').boundingBox()
   assert(['x','y','width','height'].every(name=>Math.abs(searchPanel[name]-openBounds[name])<1.1))
   const second=page.locator('.finder [role=option]').nth(1)
   await second.hover()
   assert.equal(await second.getAttribute('aria-selected'),'true')
   await field.hover()
   await page.waitForTimeout(145)
   assert.equal(await page.locator('.finder [aria-selected=true]').count(),0)
   assert.equal(await field.getAttribute('aria-activedescendant'),null)
   await field.fill('TYO')
   await field.press('Enter')
   await wait('[data-detail]')
   await page.keyboard.press('Escape')
   await wait('[data-home]')
   await page.locator('[aria-label="定位当前出口"]').click()
   await page.waitForTimeout(980)
   await page.locator('.browse').click()
   await field.fill('zzz-not-a-city')
   await page.locator('.finder [role=status]').waitFor()
   await field.press('ArrowDown')
   await field.press('Enter')
   assert(await field.isVisible())
   await field.fill('PAR')
   await page.waitForTimeout(1270)
   assert.equal(await tag.getAttribute('data-label'),'fr-par')
   await inspect('preview','.finder')
   await field.press('Escape')
   await page.waitForTimeout(1220)
   assert.equal(await tag.getAttribute('data-label'),v.active)
   assert(Math.abs(await radius()-initial)<1)
   const point=async()=>tag.evaluate(el=>{const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.bottom+15}})
   const p=await point()
   // Make a close pair even on a large display. Both entries are fixture data.
   await page.evaluate(()=>testUpdate({cities:[snap.cities[0],{...snap.cities[0],name:'大阪',code:'OSA',key:'jp-osa',lon:snap.cities[0].lon-1}]}))
   await page.waitForTimeout(180)
   await page.mouse.click(p.x,p.y)
   await field.waitFor()
   assert.equal(await page.locator('.finder section button').count(),2)
   await field.press('ArrowDown')
   await page.waitForTimeout(1040)
   assert.equal(await tag.getAttribute('data-label'),'jp-osa')
   await page.evaluate(()=>testUpdate({upMbps:12}))
   await inspect('nearby','.finder')
   assert(!await page.locator('.summary .primary').isVisible())
   assert(await page.locator('.finder [aria-selected=true]').evaluate(el=>{
     const r=el.getBoundingClientRect()
     return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
   }))
   assert.equal(await field.getAttribute('aria-activedescendant'),'option-jp-osa')
   await field.press('Enter')
   await wait('[data-detail]')
   assert.equal(await page.evaluate(()=>snap.city),'jp-osa')
   await page.keyboard.press('Escape')
   await wait('[data-home]')
   assert.equal(await tag.getAttribute('data-label'),'jp-osa')
   assert(Math.abs(await radius()-initial)<1)
   await page.evaluate(cities=>testUpdate({cities}),cities)
   await page.locator('[aria-label="定位当前出口"]').click()
   await page.waitForTimeout(1300)
   assert.equal(await tag.getAttribute('data-label'),v.active)
   if(width===1120){
     const count=await page.evaluate(()=>packets.length)
     await page.evaluate(()=>testUpdate({cities:[snap.cities[0]]}))
     await page.waitForTimeout(230)
     const target=await point()
     await page.mouse.dblclick(target.x,target.y)
     await wait('[data-detail]')
     assert.equal(await page.evaluate(()=>packets.length),count+1)
     await page.keyboard.press('Escape')
     await wait('[data-home]')
     await page.evaluate(cities=>testUpdate({cities}),cities)
     const mark=await point()
     await page.mouse.move(mark.x,mark.y)
     await page.mouse.wheel(0,-100)
     await page.waitForTimeout(1500)
     assert(await radius()>initial*1.15)
     const after=await point()
     assert(Math.hypot(mark.x-after.x,mark.y-after.y)<2.5)
     await page.mouse.move(after.x,after.y+1)
     await page.waitForTimeout(220)
     await tag.hover()
     await page.waitForTimeout(540)
     assert((await tag.innerText()).includes('个节点'))
     await tag.click()
     await wait('[data-detail]')
     await page.locator('[data-back]').click()
     await wait('[data-home]')
     assert(await radius()>initial*1.15)
     await page.locator('[aria-label="定位当前出口"]').click()
     await page.waitForTimeout(840)
     const bounds=await page.locator('.ms-earth-marks').boundingBox()
     await page.mouse.dblclick(bounds.x+bounds.width*.75,bounds.y+bounds.height*.61)
     await page.waitForTimeout(1200)
     assert(await radius()>initial*1.5)
     await page.locator('[aria-label="定位当前出口"]').click()
     await page.waitForTimeout(880)
   }
   console.log('globe interactions passed',id)
 }
 await page.locator('[data-city]').first().click()
 await inspect('city','[data-host]',width===1120||width===500||width===900)
 await page.locator('[data-host]').first().click()
 if(width===1120){
   const history=page.getByRole('slider',{name:'下载历史'})
   await history.press('ArrowLeft')
   assert.equal(await history.getAttribute('aria-valuenow'),'6')
   await page.getByText('快测',{exact:true}).first().click()
   await page.getByText('深测',{exact:true}).first().click()
 }
 await page.evaluate(r=>testUpdate({round:r,busy:true,message:'正在测速 · xa-tyo-wg-009'}),round)
 await inspect('progress','.progress',width===1120||width===768||width===500)
 assert(await page.locator('.cityAction .stop').evaluate(el=>{
    const r=el.getBoundingClientRect()
    return r.top>=0 && r.bottom<innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
 }))
 await page.evaluate(()=>testUpdate({busy:false,round:null,message:'模拟测速完成'}))
 await inspect('result','.detail',width===1120)
 // Pin and Ping belong to the public dashboard, independently of the download-only fixture.
 const pinStart=await page.evaluate(()=>packets.length)
 const pin=page.locator('.pinBtn')
 const currentHost=(await page.locator('.hostTitle strong').first().innerText()).trim()
 assert.match(await page.locator('.detail .mini').innerText(),/Ping\s+\d+(?:\.\d+)?\s*ms/)
 await pin.click()
 await page.locator('.pinBtn[aria-pressed=true]').waitFor()
 await inspect('pin','.detail',width===1120)
 await pin.click()
 await page.locator('.pinBtn[aria-pressed=false]').waitFor()
 assert.deepStrictEqual(await page.evaluate(i=>packets.slice(i),pinStart),[{type:'pin',host:currentHost},{type:'pin',host:''}])
 console.log('pin and Ping passed',id)
 if(width===1120){
   await page.evaluate(()=>testUpdate({relays:snap.relays.map(r=>({...r,history:[]}))}))
   await inspect('empty','text=当前网络暂无有效测速')
   await page.evaluate(()=>testUpdate({relays:[]}))
   await wait('text=没有匹配的节点')
 }
 await page.locator('[data-back]').click();await wait('[data-home]')
 for(const key of ['ranking','logs','settings']){
   await page.locator('[data-nav="'+key+'"]').click()
   await inspect(key,'.ms-tools',width===1120||width===500||width===900)
   if (key==='settings'){
     const advanced=page.getByRole('button',{name:'高级设置',exact:true})
     const about=page.getByRole('button',{name:'关于',exact:true})
     const strategy=page.getByRole('combobox',{name:'优选策略',exact:true})
     const visibleNumbers=page.getByRole('spinbutton')
     const visibleSliders=page.getByRole('slider')
     assert.equal(await visibleSliders.count(),0)
     const panel=page.locator('.mst-advanced')
     const details=page.locator('.mst-about')
     const selected=page.getByRole('combobox',{name:'外观',exact:true})
     assert.equal(await visibleNumbers.count(),0)
     assert.equal(await advanced.getAttribute('aria-expanded'),'false')
     assert.equal(await about.getAttribute('aria-expanded'),'false')
     assert.equal(await strategy.getAttribute('value'),'0')
     assert.equal(await page.locator('.mst-prefs .mst-heading p,.mst-mode small,.mst-pin').count(),0)
     if(width===1120||width===500){
       await page.evaluate(()=>testUpdate({recoveryPending:true}))
       await page.locator('.mst-attention').waitFor()
       assert((await page.locator('.mst-attention').innerText()).includes('核验'))
       assert.equal(await visibleNumbers.count(),0)
       await page.evaluate(()=>testUpdate({recoveryPending:false}))
       await page.locator('.mst-attention').waitFor({state:'detached'})
     }
     // Use the actual portal options. Dispatching a synthetic change bypasses
     // hit testing, keyboard navigation, dismissal and the host's autosave path.
     const openList=async trigger=>{
       const name=await trigger.getAttribute('id')
       await trigger.click()
       const menu=page.locator('#'+name+'-list')
       await menu.waitFor()
       assert.equal(await trigger.getAttribute('aria-expanded'),'true')
       return menu
     }
     const closed=async (trigger,menu)=>{
       await menu.waitFor({state:'hidden'})
       assert.equal(await trigger.getAttribute('aria-expanded'),'false')
     }
     const choose=async (trigger,value)=>{
       const menu=await openList(trigger)
       await menu.locator('[role=option][data-value="'+value+'"]').click()
       await closed(trigger,menu)
       await page.waitForFunction(({name,value})=>document.getElementById(name)?.value===value,
         {name:await trigger.getAttribute('id'),value})
     }
     const checkMenu=async (trigger,options)=>{
       const name=await trigger.getAttribute('id')
       const menu=await openList(trigger)
       await inspect(name+'-menu','#'+name+'-list',width===1120||width===500||width===900)
       const rows=menu.getByRole('option')
       assert.equal(await rows.count(),options.length)
       for(const [key,label] of options){
         const row=menu.locator('[role=option][data-value="'+key+'"]')
         assert((await row.innerText()).includes(label))
       }
       assert(await menu.evaluate(el=>{
         const r=el.getBoundingClientRect()
         if(!r.width||!r.height||r.left<-.5||r.top<-.5||r.right>innerWidth+.5||
            r.bottom>innerHeight+.5||el.scrollWidth>el.clientWidth+2)return false
         // Scrollable menus may clip rows, but each fully visible row must
         // receive pointer events above the application surface.
         const shown=[...el.querySelectorAll('[role=option]')].filter(row=>{
           const b=row.getBoundingClientRect()
           return b.top>=r.top&&b.bottom<=r.bottom
         })
         return shown.length>0&&shown.every(row=>{
           const b=row.getBoundingClientRect()
           return b.left>=r.left-1&&b.right<=r.right+1&&row.scrollWidth<=row.clientWidth+2&&
             row.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2))
         })
       }),name+' menu clipped or obscured '+id)
       await page.keyboard.press('ArrowDown')
       await page.keyboard.press('Escape')
       await closed(trigger,menu)
     }
     const presets=[
       ['下载优先',75,20,5],['只看下载',100,0,0],['日常均衡',50,35,15],
       ['稳定优先',35,60,5],['上传优先',30,20,50],['双向传输',40,20,40]
     ]
     await checkMenu(strategy,[...presets.map(([label],i)=>[i,label]),[6,'最低 Ping'],[7,'综合均衡'],[-1,'自定义权重']])
     for (const [index, weights] of [[6,[0,0,0,100]],[7,[55,20,5,20]],[0,[75,20,5,0]]]) {
       await choose(strategy,String(index))
       await page.waitForFunction(w=>!snap.parameterDraft &&
          [snap.settings.downloadWeight,snap.settings.stabilityWeight,snap.settings.uploadWeight,snap.settings.pingWeight].every((n,i)=>n===w[i]),weights)
       if(index===7){
         await advanced.click()
         await panel.waitFor()
         assert.equal(await visibleSliders.count(),4)
         assert.equal(await page.getByRole('slider',{name:'Ping 延迟',exact:true}).inputValue(),'20')
         await inspect('extended-weights','.mst-weights',width===1120)
         await advanced.click()
         await panel.waitFor({state:'hidden'})
       }
     }
     // Reuse the same bundle for the three-input host's full interaction suite.
     await page.evaluate(()=>testUpdate({extended:false}))
     const menuStart=await page.evaluate(()=>packets.length)
     const outside=await openList(strategy)
     // Closing a menu over the settings surface must not activate any
     // underlying control (especially a working-mode button).
     await page.locator('.mst-menu-veil').click({position:{x:5,y:5}})
     await closed(strategy,outside)
     await checkMenu(strategy,[...presets.map(([label],i)=>[i,label]),[-1,'自定义权重']])
     await checkMenu(selected,[['system','跟随系统'],['light','浅色'],['dark','深色'],['schedule','按时间切换']])
     assert.equal(await page.evaluate(()=>packets.length),menuStart)
     assert.equal(await strategy.getAttribute('value'),'0')
     assert.equal(await selected.getAttribute('value'),'system')
     const strategyList=await openList(strategy)
     await page.keyboard.press('Home')
     await page.keyboard.press('ArrowDown')
     await page.keyboard.press('Enter')
     await closed(strategy,strategyList)
     // Test the new choices independently, then restore the original
     // settings before exercising draft preservation and the sliders.
     for(const i of [1,2,3,4,5,0]){
       if(i!==1)await choose(strategy,String(i))
       assert.equal(await strategy.getAttribute('value'),String(i))
       const edits=await page.evaluate(start=>packets.slice(start),menuStart)
       const patch=edits.at(-1)
       assert.equal(patch?.type,'parameters')
       const {downloadWeight,stabilityWeight,uploadWeight}=patch.settings
       assert.deepStrictEqual([downloadWeight,stabilityWeight,uploadWeight],presets[i].slice(1))
       assert.equal(await advanced.getAttribute('aria-expanded'),'false')
     }
     assert.equal(await page.evaluate(()=>packets.length)-menuStart,presets.length)
     await page.waitForFunction(()=>snap.settings.downloadWeight===75&&snap.settings.stabilityWeight===20&&
       snap.settings.uploadWeight===5&&!snap.parameterDraft)
     console.log('presets passed',id)
     const toggleAdvanced=async()=>{
       const wasOpen=await advanced.getAttribute('aria-expanded')==='true'
       await advanced.click()
       await panel.waitFor({state:wasOpen?'hidden':'visible'})
       assert.equal(await advanced.getAttribute('aria-expanded'),String(!wasOpen))
     }
     const beforeMenus=await page.evaluate(()=>packets.length)
     await about.click()
     await details.waitFor()
     assert((await details.innerText()).includes('1.4.3')&&(await details.innerText()).includes('2026.5'))
     assert.equal(await visibleNumbers.count(),0)
     await about.press('Space')
     await details.waitFor({state:'hidden'})
     await toggleAdvanced()
     assert.equal(await visibleNumbers.count(),5)
     assert.equal(await visibleSliders.count(),3)
     assert.equal(await advanced.getAttribute('aria-expanded'),'true')
     await inspect('advanced','.mst-advanced',width===1120||width===500)
     assert.equal(await page.evaluate(()=>packets.length),beforeMenus)
     assert.equal(await selected.count(),1)
     assert.equal(await selected.getAttribute('value'),'system')
     const clocks=page.locator('.mst-clocks input')
     const saveBar=page.getByRole('button',{name:/保存参数|保存设置|还原修改/})
     const issue=page.locator('.mst-issue')
     assert.equal(await saveBar.count(),0)
     const field=page.locator('input[aria-label=定期评估间隔]')
     if(width===1120)await field.fill('8')
     await toggleAdvanced()
     assert.equal(await visibleNumbers.count(),0)
     const start=await page.evaluate(()=>packets.length)
     for(const choice of ['dark','light','system']){
       await choose(selected,choice)
       await page.waitForFunction(({choice,scheme})=>document.documentElement.dataset.theme===(choice==='system'?scheme:choice)&&
         document.querySelector('#appearance')?.value===choice,{choice,scheme})
       assert.equal(await clocks.count(),0)
       if(width===1120){
         assert.equal(await field.inputValue(),'8')
         assert.equal(await saveBar.count(),0)
       }
     }
     assert.deepStrictEqual(await page.evaluate(i=>packets.slice(i),start),['dark','light','system'].map(value=>({type:'appearance',value})))
     await choose(selected,'schedule')
     await page.waitForFunction(()=>document.documentElement.dataset.theme==='light'&&document.querySelectorAll('.mst-clocks input').length===2)
     const day=page.getByLabel('浅色开始时间'), night=page.getByLabel('深色开始时间')
     assert.equal(await day.inputValue(),'07:00')
     assert.equal(await night.inputValue(),'19:00')
     if(width===1120){
       await toggleAdvanced()
       await field.fill('6')
       await toggleAdvanced()
     }
     assert.equal(await saveBar.count(),0)
     await page.locator('.ms-tools').evaluate(el=>el.scrollTop=0)
     await selected.focus()
     await inspect('default-time','.mst-clocks',width===1120||width===500||width===900)
     if(width===1120){
       await toggleAdvanced()
       await field.fill('8')
       await toggleAdvanced()
     }
     const count=await page.evaluate(()=>packets.length)
     await day.fill('19:00')
     assert.equal(await day.getAttribute('aria-invalid'),'true')
     assert.equal(await page.evaluate(()=>packets.length),count)
     await day.press('Escape')
     assert.equal(await day.inputValue(),'07:00')
     await night.fill('')
     assert.equal(await night.getAttribute('aria-invalid'),'true')
     await page.evaluate(()=>{testUpdate({downMbps:12});return new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))})
     assert.equal(await night.inputValue(),'')
     assert.equal(await night.getAttribute('aria-invalid'),'true')
     await page.getByRole('button',{name:'还原',exact:true}).click()
     assert.equal(await night.inputValue(),'19:00')
     assert.equal(await page.evaluate(()=>packets.length),count)
     await page.evaluate(()=>testUpdate({lightAt:'06:15',darkAt:'20:45'}))
     await page.waitForFunction(()=>[...document.querySelectorAll('.mst-clocks input')].map(i=>i.value).join(',')==='06:15,20:45')
     await day.fill('22:20')
     await night.fill('05:40')
     await page.waitForFunction(()=>snap.lightAt==='22:20'&&snap.darkAt==='05:40'&&document.documentElement.dataset.theme==='dark')
     await choose(selected,'light')
     assert.equal(await clocks.count(),0)
     await choose(selected,'schedule')
     await page.waitForFunction(()=>document.querySelector('#appearance')?.value==='schedule')
     assert.equal(await day.inputValue(),'22:20')
     assert.equal(await night.inputValue(),'05:40')
     await inspect('schedule','.mst-clocks',true)
     await choose(selected,'system')
     await page.waitForFunction(s=>document.documentElement.dataset.theme===s,scheme)
     assert.equal(await clocks.count(),0)
     if(width===1120){
       assert.equal(await field.inputValue(),'8')
       await page.waitForFunction(()=>snap.settings.intervalHours===8 && !snap.parameterDraft)
       assert.equal(await saveBar.count(),0)
     }
     console.log('appearance passed',id)
     const beforeEdits=await page.evaluate(()=>packets.length)
     await choose(strategy,'-1')
     assert.equal(await visibleNumbers.count(),5)
     assert.equal(await visibleSliders.count(),3)
     const download=page.getByRole('slider',{name:'下载速度',exact:true})
     const stability=page.getByRole('slider',{name:'持续稳定性',exact:true})
     const upload=page.getByRole('slider',{name:'上传速度',exact:true})
     const pie=page.locator('.mst-pie[role="img"]')
     const names=['下载速度','持续稳定性','上传速度']
     assert.equal((await page.locator('.mst-weights h2').innerText()).trim(),'评分权重')
     const shares=async expected=>{
       const current=await visibleSliders.evaluateAll(ranges=>ranges.map(r=>[
         r.valueAsNumber,r.getAttribute('aria-valuetext'),r.nextElementSibling.innerText]))
       const actual=current.map(r=>r[0])
       if(expected)assert.deepStrictEqual(actual,expected)
       assert.equal(await pie.getAttribute('aria-label'),'评分权重，'+actual.map((n,i)=>names[i]+' '+n+'%').join('，'))
       assert(await pie.evaluate((svg,values)=>{
         const slices=[...svg.querySelectorAll('g')]
         const dots=[...document.querySelectorAll('.mst-weight > span:first-child')]
         if(slices.length!==values.filter(Boolean).length)return false
         if(dots.some(d=>d.scrollWidth>d.clientWidth+1 ||
           d.getBoundingClientRect().height>parseFloat(getComputedStyle(d).lineHeight)+1))return false
         const colors=dots.map(d=>getComputedStyle(d,'::before').backgroundColor)
         if(new Set(colors).size!==values.length || colors.some(c=>{
           const rgb=c.match(/\d+/g).map(Number)
           return Math.max(...rgb)-Math.min(...rgb)>15
         }))return false
         let sum=0
         return values.every((n,i)=>{
           if(!n)return true
           const slice=svg.querySelector('g[data-weight="'+['download','stability','upload'][i]+'Weight"]')
           const angle=(sum+n/2)*Math.PI/50
           sum+=n
           const mid=new DOMPoint(50+40*Math.sin(angle),50-40*Math.cos(angle))
           return slice && getComputedStyle(slice).fill===getComputedStyle(dots[i],'::before').backgroundColor &&
             slice.querySelector(n===100?'circle':'path')?.isPointInFill(mid)
         })
       },actual))
       assert.equal(actual.reduce((a,b)=>a+b,0),100)
       assert(actual[0]>=1&&actual.every(n=>Number.isInteger(n)&&n>=0))
       for(const [n,spoken,shown] of current)assert(spoken===n+'%'&&spoken===shown)
       assert.equal(await issue.count(),0)
       return actual
     }
     await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='下载速度')
     assert(await download.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
     await shares([75,20,5])
     await pie.scrollIntoViewIfNeeded()
     const bounds=await pie.boundingBox()
     assert(bounds.width>=60 && Math.abs(bounds.width-bounds.height)<1)
     const at=async percent=>{
       const theta=percent*Math.PI/50
       await page.mouse.move(bounds.x+bounds.width*(.5+.4*Math.sin(theta)),bounds.y+bounds.height*(.5-.4*Math.cos(theta)))
       await page.mouse.down()
       await page.mouse.up()
     }
     for(const [i,angle] of [[1,85],[2,97.5],[0,37.5]]){
       await at(angle)
       assert(await visibleSliders.nth(i).evaluate(el=>document.activeElement===el))
       assert.equal(await page.locator('.mst-weight[data-lit=true]').count(),1)
     }
     await page.mouse.move(1,1)
     await page.waitForFunction(()=>!document.querySelector('.mst-weight[data-lit=true]'))
     assert.equal(await page.evaluate(()=>packets.length),beforeEdits)
     await download.press('ArrowLeft')
     await shares([74,21,5])
     await download.press('End')
     await shares([100,0,0])
     await download.press('Home')
     await shares([1,79,20])
     await download.fill('60')
     await shares([60,32,8])
     if(width===1120||width===500||width===900){
       await page.waitForFunction(()=>snap.settings.downloadWeight===60&&!snap.parameterDraft)
       await download.evaluate(e=>e.blur())
       await inspect('pie','.mst-pie',true)
       await download.evaluate(e=>e.scrollIntoView({block:'center'}))
       const box=await download.boundingBox()
       const x=n=>box.x+9.5+(box.width-19)*(n-1)/99,y=box.y+box.height/2
       await page.mouse.move(x(60),y)
       await page.mouse.down()
       await page.mouse.move(box.x+box.width+5,y,{steps:7})
       await shares([100,0,0])
       await page.mouse.move(x(60),y,{steps:9})
       await page.mouse.up()
       await shares([60,32,8])
       await page.mouse.move(1,1)
     }
     await download.fill('75')
     await stability.fill('40')
     await shares([56,40,4])
     await stability.press('End')
     await shares([1,99,0])
     await stability.fill('20')
     await shares([75,20,5])
     await upload.fill('24')
     await shares([60,16,24])
     await upload.press('End')
     await shares([1,0,99])
     await upload.fill('5')
     await shares([75,20,5])
     await toggleAdvanced()
     assert.equal(await visibleSliders.count(),0)
     await toggleAdvanced()
     await shares([75,20,5])
     console.log('pie passed',id)
     console.log('sliders passed',id)
     await field.fill('49')
     await field.press('Enter')
     assert.equal(await field.getAttribute('aria-invalid'),'true')
     await toggleAdvanced()
     await page.getByRole('button',{name:'定位',exact:true}).click()
     assert.equal(await field.inputValue(),'49')
     await field.fill('9')
     await field.fill('')
     await issue.waitFor()
     assert((await issue.innerText()).includes('请填写'))
     assert.notEqual(await page.evaluate(()=>snap.settings.intervalHours),9)
     if(width===1120||width===500){
       await inspect('empty-parameter','.mst-issue')
       await page.locator('[data-nav=logs]').click()
       await page.getByRole('heading',{name:'日志'}).waitFor()
       await page.locator('[data-nav=settings]').click()
       await issue.waitFor()
       await page.getByRole('button',{name:'定位',exact:true}).click()
       assert.equal(await field.inputValue(),'')
       await field.fill('9')
       const cap=page.getByRole('spinbutton',{name:'全球测速候选数上限'})
       await cap.fill('1')
       await toggleAdvanced()
       await page.getByRole('button',{name:'定位',exact:true}).click()
       assert(await cap.evaluate(e=>e===document.activeElement))
       await cap.fill('5')
     }else await field.fill('9')
     await page.evaluate(()=>testUpdate({downMbps:10}))
     await toggleAdvanced()
     await choose(strategy,'1')
     assert.equal(await visibleNumbers.count(),0)
     assert.equal(await field.inputValue(),'9')
     const submitted={intervalHours:9,cooldownMinutes:90,improvementPercent:20,budgetMiB:1536,maxCandidates:5,downloadWeight:100,stabilityWeight:0,uploadWeight:0}
     await page.waitForFunction(()=>snap.settings.downloadWeight===100 && snap.settings.intervalHours===9 && !snap.parameterDraft)
     const edits=await page.evaluate(i=>packets.slice(i),beforeEdits)
     assert(edits.every(e=>e.type==='parameters'))
     assert.deepStrictEqual(edits.at(-1),{type:'parameters',settings:submitted})
     assert.equal(await issue.count(),0)
     assert.equal(await saveBar.count(),0)
     await toggleAdvanced()
     assert.equal(await download.inputValue(),'100')
     await download.fill('75')
     await shares([75,20,5])
     assert.equal(await field.inputValue(),'9')
     console.log('autosave passed',id)
     console.log('disclosure passed',id)
   }
   if (key==='settings' && width===1120){
     await page.locator('.ms-tools').evaluate(el=>el.scrollTop=el.scrollHeight)
     await page.screenshot({path:output+'weights.png',scale:'css'})
   }
 }
 if(width===1120) {
  await page.locator('[data-nav="home"]').click();await wait('[data-home]')
  await page.evaluate(()=>testUpdate({recoveryPending:true,busy:true}))
  await inspect('busy','text=停止任务')
  await page.evaluate(()=>testUpdate({recoveryPending:true,busy:false}));await wait('text=只读核验恢复记录')
  await page.getByText('只读核验恢复记录',{exact:true}).click()
  await page.evaluate(()=>testUpdate({recoveryPending:false,busy:false,automationStatus:'安全监控中。自动优选已关闭。',settings:{...snap.settings,pinnedHostname:'',mode:0,approval:false}}))
  await inspect('monitor','[data-home]')
  assert.deepStrictEqual(await search.boundingBox(),launch)
  assert.equal(await page.locator('button.mode,button.events,button.statusNote,.summary button.soft').count(),0)
  for(const key of ['settings','logs'])assert.equal(await page.locator('[data-nav="'+key+'"]').count(),1)
  assert.equal(await page.getByRole('button',{name:'搜索城市',exact:true}).count(),1)
  const sent=await page.evaluate(()=>packets.length)
  assert.equal(await page.locator('.statusNote').count(),0)
  assert((await page.locator('.mode').getAttribute('title')).includes('测速'))
  for(const sel of ['.mode','.events'])await page.locator(sel).click()
  await page.evaluate(()=>testUpdate({settings:{...snap.settings,mode:1,approval:false}}))
  await page.locator('.statusNote').click()
  assert((await page.locator('.statusNote').innerText()).includes('授权'))
  await page.evaluate(()=>testUpdate({settings:{...snap.settings,mode:0,approval:false}}))
  await page.waitForTimeout(380)
  assert(await page.locator('[data-home]').isVisible())
  await search.click()
  await page.locator('.finder input').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.finder').waitFor({state:'detached'})
  assert.equal(await page.evaluate(()=>packets.length),sent)
  assert(await search.evaluate(el=>document.activeElement===el))
  await page.evaluate(d=>testUpdate({relays:d}),relays)
  await search.click();await page.locator('.finder input').fill('TYO');await page.locator('.finder section button').first().click();await wait('[data-detail]')
 }
 const packets=await page.evaluate(()=>packets.map(x=>x.type))
 assert(packets.every((t,i)=>(i>=sweepStart&&i<regionEnd)||(i>=pinStart&&i<pinStart+2&&t==='pin')||['city','ready','verify','appearance','parameters'].includes(t)))
 console.log('checked',id,packets.join('/'),JSON.stringify(failures.slice(-1)))
 await c.close()
 }
 }finally{await browser.close()}
 fs.writeFileSync(output+'scaling.json',JSON.stringify({sizes,failures},null,2));assert.deepStrictEqual(failures,[])
}
run().catch(e=>{console.error(e);process.exitCode=1})
