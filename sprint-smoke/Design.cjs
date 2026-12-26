// Render the actual bundled WebView pages in isolation. Never load the desktop bridge.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const { chromium } = require('node:module').createRequire(path.join(root, 'Web/package.json'))('playwright')
// Extra CSS viewport checks run on the last build. They never replace the default build matrix.
const extra = require.main === module ? process.argv.slice(2) : []
const output = path.resolve(process.env.DESIGN_OUTPUT ||
  path.join(root, 'output/playwright', extra.length ? 'design-boundaries' : 'design'))
const url = 'https://mullvadspeed.invalid/index.html'
const hash = data => createHash('sha256').update(data).digest('hex')
const views = ['home','monitor','recovery','sweep','search','countries','region','city','ranking','logs','settings','weights']
const cases = extra.length ? extra.map(spec => {
  const match = /^(\d{3,4})x(\d{3,4})-(light|dark)$/.exec(spec)
  if (!match || +match[1] > 2560 || +match[2] > 1920) throw Error('Expected 480x580-light or similar')
  return [+match[1], +match[2], 1, match[3]]
}) : [
  // CSS width, height, Windows scale or emulated DPR, palette
  [1120, 760, 1, 'light'], [1120, 760, 1.25, 'dark'], [768, 900, 1.5, 'light'],
  [500, 454, 2, 'dark'], [390, 844, 3, 'light'], [360, 800, 2, 'dark'], [320, 720, 2, 'light']
]

function fixture() {
  const names = new Intl.DisplayNames(['zh-CN'], { type: 'region' })
  const cities = JSON.parse(fs.readFileSync(path.join(__dirname, 'relay-cities.json'), 'utf8').replace(/^\uFEFF/, ''))
    .map(c => ({
      key: c.CountryCode + '-' + c.CityCode, code: c.CityCode.toUpperCase(),
      name: ({ tyo: '东京', osa: '大阪', hkg: '香港' })[c.CityCode] || c.City,
      country: names.of(c.CountryCode.toUpperCase()), lat: c.Latitude, lon: c.Longitude, count: c.Count
    }))
  const active = 'jp-tyo'
  const time = i => new Date(2026, 6, 2, 16, 28 - i).toISOString()
  const relays = Array.from({ length: cities.find(c => c.key === active).count }, (_, i) => ({
    host: 'xx-tyo-wg-' + String(i + 1).padStart(3, '0'), provider: ['Pacific', 'Northern', 'Aurora'][i % 3],
    history: Array.from({ length: 12 }, (_, j) => ({
      at: time(j * 7), valid: true, deep: true, sameNetwork: true, meanMbps: 732 - 50*i + 40*Math.sin(j),
      p10Mbps: 604 - 45*i, uploadMbps: 88 - i, ping: null
    }))
  }))
  return {
    type: 'snapshot', version: '2026.5', appearance: 'system', automaticAppearance: 'system',
    extended: true, active, cities, relays, node: relays[0].host, state: '已连接',
    downMbps: 486.2, upMbps: 38.5, totalBytes: 1883461412, windowBytes: 226000000,
    lastRun: time(12), nextRun: null, busy: false, compatible: true, checking: false, recoveryPending: false,
    message: '已完成东京节点测速', automationStatus: '手动模式，按需测速',
    settings: { mode: 1, approval: true, intervalHours: 6, improvementPercent: 20, cooldownMinutes: 90,
      budgetMiB: 1536, maxCandidates: 5, downloadWeight: 75, stabilityWeight: 20, uploadWeight: 5,
      pingWeight: 0, pinnedHostname: '' },
    rankings: relays.map(({ host, provider, history }, i) => ({ node: host, provider, score: 97 - i*4,
      downMbps: history[0].meanMbps, upMbps: history[0].uploadMbps, p10Mbps: history[0].p10Mbps, at: time(i) })),
    history: relays.flatMap(r => r.history.map(d => ({ node: r.host, at: d.at, downMbps: d.meanMbps,
      p10Mbps: d.p10Mbps, upMbps: d.uploadMbps }))),
    logs: [{ at: time(12), kind: '测速', message: '已完成东京节点测速' },
      { at: time(24), kind: '切换', message: '已恢复至 xx-tyo-wg-001' }]
  }
}

// Runs in the isolated document. Vertical list scrolling and optional abbreviated
// metadata are allowed. Actions, headings and numeric results must remain legible.
function inspect() {
  const issues = []
  const box = e => e.getBoundingClientRect()
  const visible = selector => [...document.querySelectorAll(selector)].filter(e =>
    e.clientWidth && e.clientHeight && getComputedStyle(e).visibility === 'visible')
  const name = e => e.getAttribute('aria-label') || e.className || e.tagName
  const groups = 'html,body,header,nav,main,.page,.home,.summary,.placebar,.actions,.rates,.regions,.searchField,' +
    '.countryActions,.sweepStatus,.sweepHead,.regionCity,.overviewFoot,.city,.cityTop,.cityMain,.relayList,.toolbar,.relay,.detail,' +
    '.ms-tools,.mst-content,.mst-heading,.mst-filter,.mst-group,.mst-panel,.mst-event,.mst-rank-line,' +
    '.mst-advanced,.mst-field,.mst-weights,.mst-item,.mst-mode,.mst-row'
  for (const el of visible(groups)) {
    if (el.scrollWidth > el.clientWidth + 2) issues.push([name(el), 'overflow', el.scrollWidth, el.clientWidth])
  }
  const controls = visible('nav button,.placebar button,.actions button,.countryActions button,.regionCity button,.regions [data-country],' +
    '.cityTop button,.mst-mode button,.mst-open,.location h1,.searchField strong,.regionConnect b,.mst-heading h1')
  for (const el of controls) {
    const r = box(el)
    if (r.left < -1 || r.right > innerWidth + 1) issues.push([name(el), 'outside viewport', r.left, r.right])
    if (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2)
      issues.push([name(el), 'clipped label', el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight])
  }
  for (const selector of ['header > *', 'nav button', '.placebar button', '.actions button', '.countryActions button',
    '.regionCity button', '.cityTop > *', '.mst-mode button', '.mst-filter > *', '.overviewFoot > *']) {
    const row = visible(selector)
    for (let i = 1; i < row.length; i++) {
      const a = box(row[i-1]), b = box(row[i])
      const xGap = Math.max(b.left - a.right, a.left - b.right)
      const yGap = Math.max(b.top - a.bottom, a.top - b.bottom)
      if (Math.max(xGap, yGap) < -1) issues.push([selector, 'overlap', i, xGap, yGap])
      if (['.placebar button', '.countryActions button', '.actions button'].includes(selector)
          && Math.max(xGap, yGap) < 3) issues.push([selector, 'insufficient separation', i, xGap, yGap])
      if (['nav button', '.placebar button', '.countryActions button', '.mst-mode button'].includes(selector)
          && yGap < 0 && Math.abs(a.top + a.height/2 - b.top - b.height/2) > 2)
        issues.push([selector, 'misaligned centers', i, a.top, b.top])
    }
  }
  if (matchMedia('(pointer:coarse)').matches) {
    for (const el of visible('nav button,.placebar button,.actions button,.countryActions button,.regionCity button,.regions [data-country],' +
          '.cityTop button,.mst-mode button,.mst-open,.depth button,.mst-weight input,.ms-earth-tools button')) {
      const { width, height } = box(el)
      if (width < 44 || height < 44) issues.push([name(el), 'touch target below 44px', width, height])
    }
  }
  for (const dot of visible('.relay .name .dot')) {
    const label = dot.parentElement
    const first = document.createRange()
    first.selectNodeContents(label.firstChild)
    const line = first.getClientRects()[0]
    if (line && box(dot).top > line.bottom) issues.push(['current relay marker wrapped below its label'])
  }
  const stop = visible('.actions .stop')[0]
  const track = visible('.sweepTrack')[0]
  if (stop && track) {
    const a = box(stop), b = box(track)
    if (a.bottom > innerHeight + 1 || b.bottom > innerHeight + 1) issues.push(['stop or progress below fold',a.bottom,b.bottom])
    if (a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom) issues.push(['stop obscures progress'])
  }
  const nav = visible('nav')[0]
  if (!nav || visible('nav button').length !== 4) issues.push(['navigation missing'])
  else if (box(nav).left < 4 || innerWidth - box(nav).right < 4) issues.push(['navigation edge clearance'])
  return { issues, theme: document.documentElement.dataset.theme, controls: controls.length }
}

async function render(browser, [width, height, scale, theme], html, report) {
  const id = [width, height, scale, theme].join('-')
  const mobile = width < 500
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme,
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: scale, serviceWorkers: 'block',
    offline: true, reducedMotion: width === 1120 ? 'no-preference' : 'reduce' })
  let view = 'startup'
  const fail = issue => report.failures.push({ id, view, issue })
  try {
    await context.route('**/*', route => {
      if (route.request().url() !== url || !route.request().isNavigationRequest()) {
        fail('unexpected resource ' + route.request().resourceType())
        return route.abort()
      }
      return route.fulfill({ contentType: 'text/html;charset=UTF-8', body: html, headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data:; base-uri 'none'; form-action 'none'"
      } })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', e => fail(e.message))
    await page.addInitScript(data => {
      let receive
      window.showProfile = profile => receive({data:structuredClone({
        ...data,
        settings:profile==='monitor'?{...data.settings,mode:0,approval:false}:data.settings,
        recoveryPending:profile==='recovery'
      })})
      window.showTestProgress = busy => receive({ data: structuredClone(busy ? {
        ...data, busy, message: '正在快测', fullSweep: {
          stage:'quick', countryCode:'', running:true, total:608, completed:124, valid:117, skipped:7,
          node:'xx-tyo-wg-004'
        }
      } : data) })
      Object.defineProperty(window.chrome, 'webview', { value: {
        addEventListener(_, listener) { receive = listener }, removeEventListener() {},
        postMessage(text) {
          const packet = JSON.parse(text)
          if (packet.type === 'city') data.city = packet.key || null
          else if (packet.type !== 'ready') throw Error('Unexpected host request ' + packet.type)
          receive({ data: structuredClone(data) })
        }
      } })
    }, fixture())
    await page.goto(url)
    async function capture(name, selector) {
      view = name
      await page.locator(selector).first().waitFor()
      await page.mouse.move(1, 1)
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(width === 1120 ? 650 : 320)
      if (name === 'weights') {
        const weights = page.locator('.mst-weights')
        await weights.scrollIntoViewIfNeeded()
        const fullyVisible = await weights.evaluate(el => new Promise(resolve => {
          const observer = new IntersectionObserver(([entry]) => {
            observer.disconnect()
            resolve(entry.intersectionRatio >= 0.99)
          })
          observer.observe(el)
        }))
        if (!fullyVisible) fail('weight controls not fully visible')
      }
      const check = await page.evaluate(inspect)
      if (check.theme !== theme) fail('incorrect theme ' + check.theme)
      for (const issue of check.issues) fail(issue)
      const file = id + '-' + name + '.png'
      const data = await page.screenshot({ path: path.join(output, file), scale: 'css', animations: 'disabled' })
      report.snapshots.push({ id, width, height, scale, theme, mobile, view, file, sha256: hash(data), controls: check.controls })
    }
    await capture('home', '.regionLaunch')
    await page.evaluate(() => window.showProfile('monitor'))
    await capture('monitor', '.mode .m0')
    await page.evaluate(() => window.showProfile('recovery'))
    await capture('recovery', '.ms-island[data-phase=recovery]')
    await page.evaluate(() => window.showTestProgress(true))
    await capture('sweep', '.sweepTrack')
    await page.evaluate(() => window.showTestProgress(false))
    await page.locator('.sweepAction').waitFor()
    await page.keyboard.press('Control+k')
    await capture('search', '#city-list [role=option]')
    await page.keyboard.press('Escape')
    await page.locator('.regionLaunch').click()
    await capture('countries', '[data-country]')
    await page.locator('[data-country="jp"]').click()
    await capture('region', '.countrySweep')
    await page.locator('[data-open-city="jp-tyo"]').click()
    await capture('city', '[data-detail] .relay')
    for (const [key, selector] of [['ranking', 'button.mst-rank-line'], ['logs', '.mst-event'], ['settings', '.mst-mode']]) {
      await page.locator('[data-nav="' + key + '"]').click()
      await capture(key, selector)
    }
    await page.getByRole('button', { name: '高级设置', exact: true }).click()
    await capture('weights', '.mst-weight')
  } catch (e) { fail(e.message) }
  finally { await context.close() }
}

async function verify(html) {
  const report = { created: new Date().toISOString(), mock: true, buildSha256: hash(html), snapshots: [], failures: [] }
  fs.mkdirSync(output, { recursive: true })
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true, args: [
      '--disable-background-networking', '--disable-component-update', '--no-first-run', '--enable-unsafe-swiftshader'
    ] })
    for (const size of cases) await render(browser, size, html, report)
    for (const size of cases) {
      const id = size.join('-')
      const actual = report.snapshots.filter(s => s.id === id).map(s => s.view)
      if (actual.join() !== views.join()) report.failures.push({id, issue:'Incomplete screenshot coverage', actual})
    }
  } catch (e) {
    report.failures.push({issue:e.message})
  } finally {
    if (browser) await browser.close()
  }
  const record = path.join(output, 'report.json')
  fs.writeFileSync(record, JSON.stringify(report, null, 2) + '\n')
  console.log(report.snapshots.length, 'screenshots,', report.failures.length, 'issues.', record)
  if (report.failures.length) {
    console.error(report.failures.slice(0, 8))
    throw Error('Design verification failed')
  }
}

module.exports = verify
module.exports.fixture = fixture
if (require.main === module) {
  verify(fs.readFileSync(path.join(root, 'Web/dist/index.html')))
    .catch(e => { console.error(e.message); process.exitCode = 1 })
}
