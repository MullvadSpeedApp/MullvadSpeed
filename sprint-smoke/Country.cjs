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

const names=new Intl.DisplayNames(['zh-CN'],{type:'region'})
for (const city of cities)city.country=names.of(city.key.split('-')[0].toUpperCase())
// Model an official list with only HK, then add synthetic MO and TW cities.
const groupCities=[
 {key:'hk-hkg',country:'中国',name:'香港',code:'HKG',lat:22.32,lon:114.17,count:5},
 {key:'mo-mfm',country:'中国',name:'澳门',code:'MFM',lat:22.2,lon:113.55,count:2},
 {key:'tw-tpe',country:'中国',name:'台北',code:'TPE',lat:25.04,lon:121.56,count:3}]
const others=cities.filter(c=>!/^(cn|hk|mo|tw)-/.test(c.key))
const v={type:'snapshot',extended:true,settings:{mode:1,approval:true,intervalHours:6,improvementPercent:20,cooldownMinutes:90,budgetMiB:1536,maxCandidates:5,downloadWeight:75,stabilityWeight:20,uploadWeight:5,pingWeight:0,pinnedHostname:''},version:'2026.5',cities,active:cities[0].key,relays:[],node:'jp-tyo-wg-001',state:'已连接',downMbps:24,upMbps:3,totalBytes:0,windowBytes:0,busy:false,compatible:true,checking:false,recoveryPending:false,message:'',automationStatus:'手动模式，按需测速',rankings:[],history:[],logs:[]}
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--no-first-run','--enable-unsafe-swiftshader','--disable-component-update']})
 const failures=[]

 try{
 for(const [width,height,scale] of [[1120,760,1],[850,590,1.5]]){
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
   }}})

 },{...v,extended:true,helperVersion:'1.4.3',appearance:'system',automaticAppearance:'system',lightAt:'07:00',darkAt:'19:00'})
 await page.goto('https://mullvadspeed.invalid/index.html')

 const marks=page.locator('.ms-earth-marks'), plate=page.locator('.ms-earth-plate')
 await marks.waitFor()
 await page.waitForTimeout(560)
 const box=await marks.boundingBox()
 const r=Math.min(box.width*.426,box.height*.465),D=Math.PI/180,b=(cities[0].lat-11)*D
 function point(lon,lat){
   const a=(lon-cities[0].lon+18)*D, t=lat*D
   return [box.x+box.width*.5+r*Math.sin(a)*Math.cos(t),box.y+box.height*.486-r*(Math.sin(t)*Math.cos(b)-Math.cos(t)*Math.cos(a)*Math.sin(b))]
 }
 const hover=async(code,lon,lat)=>{
   const p=point(lon,lat)
   await page.mouse.move(...p)
   await page.waitForFunction(code=>document.querySelector('.ms-earth-marks').dataset.hoverCountry===code,code)
   await page.locator('.ms-country-tip').waitFor()
   await page.waitForFunction(()=>+document.querySelector('.ms-earth-plate').dataset.lift>=84)
   return p
 }
 const save=async name=>page.screenshot({path:output+name+'-'+id+'.png'})
 try{
 const pos=await hover('au',134,-24)
 assert.match(await page.locator('.ms-country-tip').innerText(),/澳大利亚/)
 await save('hover')
 await page.mouse.move(...point(160,12))
 await page.waitForFunction(()=>+document.querySelector('.ms-earth-plate').dataset.lift===0)
 await page.locator('.ms-country-tip').waitFor({state:'hidden'})
 await page.mouse.click(...pos)
 await page.locator('.regions .countrySweep').waitFor()
 assert.equal(await plate.getAttribute('data-selected-country'),'au')
 await page.mouse.move(25,25)
 await page.waitForFunction(()=>+document.querySelector('.ms-earth-plate').dataset.lift===100)
 await save('selected')
 assert.deepStrictEqual(await page.evaluate(()=>packets.map(p=>p.type)),['ready'])
 await page.locator('.regions .countrySweep').click()
 assert.deepStrictEqual(await page.evaluate(()=>packets.slice(1)),[{type:'countrySweep',country:'au'}])
 await page.locator('.regions [aria-label="关闭"]').click()
 const setGroup=members=>page.evaluate(cities=>testUpdate({cities}),others.concat(members))
 await setGroup(groupCities.slice(0,1))
 const china=await hover('cn',106,32)
 assert.match(await page.locator('.ms-country-tip').innerText(),/中国\s+1 个城市 · 5 个节点/)
 await page.mouse.click(...china)
 const panel=page.locator('.regions')
 await panel.locator('.countrySweep').waitFor()
 assert.equal(await panel.locator('.searchField strong').innerText(),'中国')
 assert.equal(await panel.locator('.regionConnect').innerText(),'连接至香港')
 await panel.locator('.regionConnect').click()
 await panel.locator('.countrySweep').click()
 await panel.locator('[aria-label="关闭"]').click()
 await setGroup(groupCities)
 await page.locator('.regionLaunch').click()
 assert.equal(await panel.locator('[data-country="hk"],[data-country="mo"],[data-country="tw"]').count(),0)
 for(const term of ['CN','香港','澳门','台湾','HK','MO','TW','Taiwan','Hong Kong','Macau']){
   await panel.locator('input').fill(term)
   await panel.locator('[data-country="cn"]').waitFor()
 }
 await panel.locator('[data-country="cn"]').click()
 await panel.locator('[data-open-city="tw-tpe"]').waitFor()
 assert.match(await panel.locator('.searchField').innerText(),/3 个城市 · 10 个节点/)
 assert.equal(await panel.locator('.regionConnect').count(),0)
 await page.mouse.move(20,20)
 await page.waitForTimeout(680)
 await save('china-group')
 await panel.locator('.countrySweep').click()
 for(const row of groupCities)await panel.locator('[data-connect-city="'+row.key+'"]').click()
 const expected=[{type:'countrySweep',country:'au'},{type:'region',country:'hk',city:''},
    {type:'countrySweep',country:'cn'},{type:'countrySweep',country:'cn'},
    ...groupCities.map(c=>({type:'region',country:c.key.slice(0,2),city:c.key.slice(3)}))]
 assert.deepStrictEqual(await page.evaluate(()=>packets.slice(1)),expected)
 await panel.locator('[aria-label="关闭"]').click()
 await setGroup([])
 await page.waitForTimeout(740)
 const empty=await hover('cn',106,32)
 await page.mouse.click(...empty)
 await page.locator('.regions').waitFor()
 assert.equal(await plate.getAttribute('data-selected-country'),'cn')
 assert.equal(await page.locator('.regions .countrySweep,.regions .regionConnect').count(),0)
 await page.locator('.regions [aria-label="关闭"]').click()
 await page.evaluate(()=>testUpdate({settings:{...snap.settings,mode:0,approval:false}}))
 await page.mouse.click(...pos)
 await page.locator('.regions').waitFor()
 assert.equal(await page.locator('.regions .countrySweep,.regions .regionConnect').count(),0)
 await page.locator('.regions [aria-label="关闭"]').click()
 await page.mouse.move(...pos);await page.mouse.down()
 await page.mouse.move(pos[0]-50,pos[1]-28,{steps:4});await page.mouse.up()
 await page.waitForTimeout(150)
 assert.equal(await page.locator('.regions').count(),0)
 assert.deepStrictEqual(await page.evaluate(()=>packets.slice(1)),expected)
 assert.deepStrictEqual(failures,[])
 console.log('country globe passed',scheme,id)
 }catch(e){
   console.error('info',id,box,await marks.getAttribute('data-hover-country'),await plate.getAttribute('data-lift'),await page.locator('.ms-country-tip').textContent())
   await save('error')
   throw e
 }finally{await c.close()}
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
