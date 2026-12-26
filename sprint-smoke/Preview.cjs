// A single-file, in-memory walkthrough of the accepted UI. No native transport.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')
const { fixture } = require('./Design.cjs')
const root = path.resolve(__dirname, '..')
const { chromium } = require('node:module').createRequire(path.join(root,'Web/package.json'))('playwright')
const out = path.join(root,'output/playwright')
const preview = path.join(out,'MullvadSpeed-preview.html')
const html = fs.readFileSync(path.join(root,'Web/dist/index.html'),'utf8')
const hash = text => createHash('sha256').update(text).digest('hex')

// This function is serialized into the preview. All state dies with the page.
function walkthrough(v) {
  const original = v.relays
  const receive = new Set()
  const emit = (data=v) => receive.forEach(f => f({data:structuredClone(data)}))
  const note = message => emit({type:'toast', message})
  let timer, clock = 0
  v.helperVersion = '离线演示'
  v.lightAt = '07:00'
  v.darkAt = '19:00'
  function settle(cancelled=false) {
    clearInterval(timer)
    v.busy = false
    if(v.fullSweep) Object.assign(v.fullSweep,{running:false,stage:cancelled?'stop':'done'})
    if(v.round) v.round.running = false
    v.message = cancelled ? '已停止演示' : '演示结束，未操作 VPN'
    v.logs.unshift({kind:'测速',at:new Date().toISOString(),message:v.message})
    emit()
    note(v.message)
  }
  function simulate(m) {
    if(v.busy) return
    v.busy = true
    v.round = v.fullSweep = null
    let i = 0
    const city = m.type==='probe', full = ['countrySweep','sweep'].includes(m.type)
    const places = v.cities.filter(c=>!m.country || (m.country==='cn' ? ['cn','hk','mo','tw'] : [m.country]).includes(c.key.split('-')[0]))
    const quickTotal = full ? Math.max(1,places.reduce((s,c)=>s+c.count,0)) : 5
    const tick = () => {
      if (document.hidden) return
      if (i>28) return settle()
      if (city) {
        const n = Math.ceil(v.relays.length * i / 28)
        v.message = '模拟城市测速 · '+n+' / '+v.relays.length
        v.round = {running:true,total:v.relays.length,at:new Date().toISOString(),
          rows:v.relays.slice(0,n).map(r=>({hostname:r.host,mbps:r.history[0].meanMbps,status:'演示'}))}
      } else if(full) {
        const deep = i>=15, total = deep ? Math.min(10,quickTotal) : quickTotal
        const completed = Math.round(total * (deep ? (i-15)/13 : i/14))
        const code = places[0]?.code.toLowerCase() || 'tyo'
        const leader = 'xx-'+code+'-wg-001'
        v.fullSweep = {running:true,stage:deep?'deep':'quick',countryCode:m.country||'',total,completed,valid:completed,
          quickTotal,quickValid:deep?quickTotal:completed,skipped:0,node:leader,leader,bestScore:97}
        v.message = deep ? '模拟持续传输' : '模拟快速筛选'
      } else {
        v.message = '模拟测速 · '+(1+Math.floor(i/6))+' / 5'
      }
      emit()
      i++
    }
    tick()
    timer = setInterval(tick,230)
  }
  window.offlinePreview = {
    addEventListener: (_,f)=>receive.add(f),
    removeEventListener: (_,f)=>receive.delete(f),
    postMessage(raw) {
      const m = JSON.parse(raw)
      switch(m.type) {
        case 'ready': {
          setTimeout(()=>emit(),520)
          setInterval(()=>{
            if(document.hidden) return
            clock++
            v.downMbps = 480 + 66*Math.sin(clock*.48) + 37*Math.sin(clock*1.6)
            v.upMbps = 34 + 7*Math.cos(clock*.67) + 4*Math.cos(clock*1.8)
            emit()
          },1050)
          return
        }
        case 'mode':
          v.settings.mode = m.mode
          v.automationStatus = ['安全监控','手动模式，按需测速','仅演示界面，不执行自动任务'][m.mode]
          break
        case 'appearance': {
          v.appearance = m.value
          if(m.lightAt && m.darkAt) Object.assign(v,{lightAt:m.lightAt,darkAt:m.darkAt})
          const now = new Date().toTimeString().slice(0,5)
          const lit = v.lightAt<v.darkAt ? now>=v.lightAt && now<v.darkAt : now>=v.lightAt || now<v.darkAt
          v.dark = m.value==='schedule' ? !lit : m.value==='system' ? null : m.value==='dark'
          break
        }
        case 'pin':
          v.settings.pinnedHostname = m.host
          note(m.host ? '模拟固定节点' : '模拟解除固定')
          break
        case 'parameters':
          if(m.settings) Object.assign(v.settings,m.settings)
          break
        case 'city': {
          const c = v.cities.find(c=>c.key===m.key)
          if (!v.busy) v.round = null
          v.city = c?.key
          v.relays = !c || c.key===v.active ? original : Array.from({length:c.count},(_,i)=>({
            ...original[i%original.length],host:'xx-'+c.code.toLowerCase()+'-wg-'+String(i+1).padStart(3,'0')
          }))
          break
        }
        case 'global': case 'sweep': case 'countrySweep': case 'probe': return simulate(m)
        case 'cancel': return settle(true)
        case 'failed': throw Error('Preview component failed')
        default: return note('离线演示不会更改 VPN 连接')
      }
      emit()
    }
  }
}

const native = 'window.chrome?.webview'
assert.equal(html.split(native).length,2,'Review the bridge before generating a preview')
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data:; base-uri 'none'; form-action 'none'; worker-src 'none'"
const marker = '<meta charset="utf-8">'
const banner = '<style>#root{height:calc(100dvh - var(--size-24))}#demo{height:var(--size-24);display:grid;place-items:center;visibility:visible;background:var(--ink);color:var(--surface);font-size:var(--type-12)}</style>'
const data = JSON.stringify(fixture()).replaceAll('<','\\u003c')
const content = html.replace(native,'window.offlinePreview')
  .replace(marker,marker+'<meta http-equiv="Content-Security-Policy" content="'+csp+'">')
  .replace('<title>MullvadSpeed</title>','<title>MullvadSpeed · 离线演示</title>')
  .replace('<body>',banner+'<body><div id="demo">离线演示 · 数据为模拟值 · 不会操作 VPN</div>')
  .replace('<script>',()=>'<script>('+walkthrough.toString()+')('+data+')</script><script>')
assert(!content.includes('webview') && content.includes('id="demo"') && content.includes('Content-Security-Policy'))
fs.mkdirSync(out,{recursive:true})
fs.writeFileSync(preview,content)

async function check() {
  const url = pathToFileURL(preview).href
  const browser = await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  try {
    const context = await browser.newContext({viewport:{width:1120,height:784},colorScheme:'light',offline:true,serviceWorkers:'block'})
    const issues = []
    await context.route('**/*',route=>{
      if(route.request().url()===url) return route.continue()
      issues.push('unexpected request')
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>issues.push(e.message))
    page.on('console',msg=>{if(msg.type()==='error') issues.push(msg.text().slice(0,120))})
    await page.goto(url)
    await page.locator('.sweepAction').click()
    await page.locator('.sweepStatus[data-stage=deep]').waitFor()
    await page.locator('.sweepStatus[data-stage=done]').waitFor()
    await page.locator('.ms-island[data-phase=idle]').waitFor()
    await page.locator('[data-nav=settings]').click()
    await page.locator('#appearance').click()
    await page.locator('[data-kind=appearance] [data-value=dark]').click()
    await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark' && !document.documentElement.dataset.mirror)
    await page.locator('[data-nav=home]').click()
    await page.locator('.browse').click()
    await page.locator('#option-jp-tyo').click()
    await page.getByRole('button',{name:'只测这个城市'}).click()
    await page.locator('.city .progress').waitFor()
    await page.getByRole('button',{name:'停止任务'}).click()
    await page.locator('.ms-island[data-phase=idle]').waitFor()
    await page.setViewportSize({width:320,height:720})
    await page.locator('[data-nav=settings]').click()
    await page.locator('#appearance').waitFor()
    assert(await page.evaluate(()=>document.getElementById('demo').offsetHeight===24 && document.body.scrollHeight<=innerHeight && document.body.scrollWidth<=innerWidth))
    assert.deepEqual(issues,[])
    const result = {buildSha256:hash(html),previewSha256:hash(content),previewOnly:true,offline:true,
      checks:['sweep','deep','finish','dark','city','cancel','narrow'],issues}
    fs.writeFileSync(path.join(out,'preview-report.json'),JSON.stringify(result,null,2)+'\n')
    console.log(result)
  } finally {await browser.close()}
}
check().catch(e=>{ console.error(e); process.exitCode=1 })
