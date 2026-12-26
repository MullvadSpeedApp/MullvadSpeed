// Run against the most recently accepted offline bundle. No installed app or VPN is involved.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { fixture } = require('./Design.cjs')
const root = path.resolve(__dirname, '..')
const { chromium } = require('node:module').createRequire(path.join(root, 'Web/package.json'))('playwright')
const output = path.join(root, 'output/playwright/motion')
const html = fs.readFileSync(path.join(root, 'Web/dist/index.html'))
const url = 'https://mullvadspeed.invalid/index.html'
const hash = data => createHash('sha256').update(data).digest('hex')
const report = { created: new Date().toISOString(), mock: true, buildSha256: hash(html), runs: [], failures: [] }

// Observe live frames. Do not slow, pause or inject animations for the screenshots.
function installMock(snapshot) {
  const probe = window.probe = { packets: [], mirrorFrames: 0, particleFrames: 0,
    lensFrames: 0, reboundFrames: 0, shapeChecks: 0, distortedFrames: 0, nav: [], animations: [] }
  document.addEventListener('animationstart', ({animationName}) => {
    if (animationName.startsWith('ms') && !probe.animations.includes(animationName))
      probe.animations.push(animationName)
  }, true)
  let listener
  window.updateMock = patch => {
    Object.assign(snapshot, patch)
    listener({ data: structuredClone(snapshot) })
  }
  Object.defineProperty(window.chrome, 'webview', { value: {
    addEventListener(_, fn) { listener = fn }, removeEventListener() {},
    postMessage(text) {
      const packet = JSON.parse(text)
      probe.packets.push(packet)
      if (packet.type === 'ready') return window.updateMock({})
      if (packet.type === 'appearance' && ['light','dark'].includes(packet.value))
        return window.updateMock({ appearance: packet.value, dark: packet.value === 'dark' })
      throw Error('Unexpected mock bridge action ' + packet.type)
    }
  } })
  document.addEventListener('click', event => {
    const key = event.target.closest('[data-nav]')?.dataset.nav
    if (key) probe.nav.push({ key, ms: Math.round(performance.now()) })
  }, true)
  // Downsample to a scratch surface to distinguish actual particles from an empty canvas.
  const scratch = document.createElement('canvas')
  const ctx = scratch.getContext('2d', { willReadFrequently: true })
  window.lensAligned = () => {
    const lens = document.querySelector('nav .ms-lens')?.getBoundingClientRect()
    const target = document.querySelector('nav [aria-current=page]')?.getBoundingClientRect()
    return !!(lens && target && ['left','top','width','height'].every(key =>
      Math.abs(lens[key] - target[key]) <= 1))
  }
  const sample = () => {
    if (document.documentElement?.hasAttribute('data-mirror')) probe.mirrorFrames++
    const click = probe.nav.at(-1)
    if (click && performance.now() - click.ms < 500) {
      if (!window.lensAligned()) probe.lensFrames++
      // A fast retarget must move the whole capsule, without stretching the ends
      // or distorting the icon. Measure layout before the button's press scale.
      const pill = document.querySelector('nav .ms-lens')
      const target = document.querySelector('nav [aria-current=page]')
      const rect = pill.getBoundingClientRect()
      const style = getComputedStyle(pill)
      const icons = document.querySelectorAll('nav button > svg')
      probe.shapeChecks++
      const stretched = [...icons].some(icon => {
        const [sx, sy = sx] = getComputedStyle(icon).scale.split(' ')
        return sx !== sy
      })
      if (stretched || Math.abs(rect.width - target.offsetWidth) > 1 ||
          Math.abs(rect.height - target.offsetHeight) > 1 || style.clipPath !== 'none' ||
          parseFloat(style.borderRadius) < Math.min(rect.width,rect.height)/2)
        probe.distortedFrames++

      if ([...icons].some(icon => icon.getAnimations().some(anim =>
        anim.effect.getKeyframes().some(frame => frame.scale)))) probe.reboundFrames++
    }
    const dust = document.querySelector('canvas.ms-dust')
    if (dust?.width && dust.height && dust.clientWidth && dust.clientHeight && probe.particleFrames < 4) {
      ctx.clearRect(0, 0, scratch.width, scratch.height)
      ctx.drawImage(dust, 0, 0, scratch.width, scratch.height)
      if (ctx.getImageData(0, 0, scratch.width, scratch.height).data.some(x => x !== 0)) probe.particleFrames++
    }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
}

async function check(browser, reducedMotion) {
  const reduced = reducedMotion === 'reduce'
  const run = { reducedMotion, frames: [], checks: [] }
  report.runs.push(run)
  const context = await browser.newContext({ viewport: { width: 1120, height: 760 }, colorScheme: 'light',
    serviceWorkers: 'block', offline: true, reducedMotion })
  try {
    await context.route('**/*', route => {
      if (route.request().url() !== url || !route.request().isNavigationRequest()) {
        report.failures.push({ reducedMotion, error: 'unexpected resource ' + route.request().resourceType() })
        return route.abort()
      }
      return route.fulfill({ contentType: 'text/html;charset=UTF-8', body: html, headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data:; base-uri 'none'; form-action 'none'"
      } })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', e => report.failures.push({ reducedMotion, error: e.message }))
    await page.addInitScript(installMock, fixture())
    const update = patch => page.evaluate(p => window.updateMock(p), patch)
    const capture = async name => {
      const file = reducedMotion + '-' + name + '.png'
      const state = await page.evaluate(() => ({
        phase: document.querySelector('.ms-island')?.dataset.phase,
        theme: document.documentElement.dataset.theme,
        mirror: document.documentElement.hasAttribute('data-mirror'),
        particles: !!document.querySelector('.ms-dust')
      }))
      const image = await page.screenshot({ path: path.join(output, file), animations: 'allow' })
      run.frames.push({ file, start: state, sha256: hash(image) })
    }

    await page.goto(url)
    const search = page.locator('.browse')
    await search.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await capture('startup')
    await page.keyboard.press('Control+k')
    const input = page.locator('.finder input')
    await input.fill('TYO')
    await input.press('ArrowDown')
    await page.locator('#option-jp-tyo[aria-selected=true]').waitFor()
    await capture('search')
    await input.press('Escape')
    await page.locator('.browse:focus').waitFor()
    run.checks.push('Ctrl+K, keyboard preview, Escape and focus restoration')

    const progress = { stage:'quick', running:true, countryCode:'', total:608, completed:124,
      valid:117, skipped:7, node:'xx-tyo-wg-004' }
    await update({ busy:true, fullSweep:progress, message:'正在快测' })
    await page.locator('.ms-island[data-phase=busy]').waitFor()
    await page.locator('.sweepTrack[aria-valuenow="124"]').waitFor()
    assert.equal(await page.locator('.actions .stop').isEnabled(), true)
    await capture('busy')
    // Trial checks the real hit target, without issuing even a mock cancel.
    await page.locator('.actions .stop').click({trial:true})
    await page.mouse.move(1,1)
    await update({ busy:false, fullSweep:null, message:'已完成东京节点测速' })
    if (!reduced) await page.waitForFunction(() => probe.particleFrames > 0)
    await capture('completion')
    await page.locator('.sweepAction').waitFor()
    await page.locator('.ms-dust').waitFor({ state:'detached' })
    await update({ recoveryPending:true })
    await page.locator('.ms-island[data-phase=recovery]').waitFor()
    await page.getByRole('button', {name:'只读核验恢复记录', exact:true}).waitFor()
    assert.equal(await page.locator('.sweepAction,.actions .stop').count(), 0)
    await capture('recovery')
    await update({ recoveryPending:false })
    await page.locator('.sweepAction').waitFor()
    run.checks.push('busy, completion, particle cleanup and recovery gate')

    // Use real mouse input without waiting for transitions to finish between tabs.
    const keys = ['ranking','logs','ranking','settings']
    const centers = await page.evaluate(list => list.map(key => {
      const rect = document.querySelector('[data-nav="'+key+'"]').getBoundingClientRect()
      return [rect.left + rect.width/2, rect.top + rect.height/2]
    }), keys)
    for (const [x,y] of centers) await page.mouse.click(x,y)
    await capture('navigation')
    const appearance = page.locator('#appearance')
    await appearance.waitFor()
    await page.locator('nav [data-nav=settings][aria-current=page]').waitFor()
    await page.waitForFunction(() => document.querySelectorAll('main .page').length === 1)
    await page.waitForFunction(() => window.lensAligned())
    assert.deepEqual(await page.evaluate(() => probe.nav.map(n => n.key)), keys)
    run.checks.push('rapid mouse navigation keeps the last selection')

    const waitTheme = value => page.waitForFunction(v => document.documentElement.dataset.theme === v &&
      !document.documentElement.hasAttribute('data-mirror') && document.querySelector('#appearance')?.value === v, value)
    await appearance.press('Enter')
    await page.locator('[data-kind=appearance] [data-value=dark]').waitFor()
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await capture('picker')
    await page.keyboard.press('Enter')
    if (!reduced) await page.waitForFunction(() => probe.mirrorFrames > 0 &&
      (!document.startViewTransition || probe.animations.includes('ms-shutter')))
    await capture('theme')
    await waitTheme('dark')
    assert(await appearance.evaluate(e => e === document.activeElement))
    await capture('dark')
    await appearance.click()
    await page.locator('[data-kind=appearance] [data-value=light]').click()
    await waitTheme('light')
    // A burst of host updates must not leave the page in a stale theme.
    for (const dark of [true,false,true]) await update({ dark, appearance:dark?'dark':'light' })
    await waitTheme('dark')
    await page.waitForTimeout(650)
    await waitTheme('dark')
    assert.equal(await page.locator('.ms-dust,.mst-flyout').count(), 0)
    await capture('settled')
    // Cross the entire strip in both directions with compact icon-only labels.
    await page.setViewportSize({width:360,height:800})
    await page.waitForFunction(() => window.lensAligned())
    for (const key of ['home','settings']) {
      await page.locator('[data-nav='+key+']').press('Enter')
      await page.locator('[data-nav='+key+'][aria-current=page]').waitFor()
      await page.waitForFunction(() => window.lensAligned())
    }
    const probe = run.probe = await page.evaluate(() => window.probe)
    assert(probe.shapeChecks > 0)
    assert.equal(probe.distortedFrames, 0, 'constant pill geometry and uniform icon scale')
    run.checks.push('fixed-shape desktop and compact navigation, keyboard jumps and retargets')
    assert.deepEqual(probe.packets,[{type:'ready'},{type:'appearance',value:'dark'},{type:'appearance',value:'light'}])
    assert.equal(probe.mirrorFrames > 0, !reduced)
    assert.equal(probe.particleFrames > 0, !reduced)
    assert.equal(probe.lensFrames > 0, !reduced, 'navigation lens travel')
    assert.equal(probe.reboundFrames > 0, !reduced, 'activation spring')
    for (const name of ['ms-sheet','ms-unfold','ms-meter','ms-jelly'])
      assert.equal(probe.animations.includes(name), !reduced, name)
    run.checks.push('keyboard and pointer theme changes, interrupted updates, motion preference and mock-only messages')
  } catch (error) { report.failures.push({ reducedMotion, error:error.message, stack:error.stack }) }
  finally { await context.close() }
}

async function main() {
  fs.mkdirSync(output, { recursive:true })
  const browser = await chromium.launch({ channel:'msedge', headless:true, args:[
    '--disable-background-networking','--disable-component-update','--no-first-run','--enable-unsafe-swiftshader'
  ] })
  try {
    for (const motion of ['no-preference','reduce']) await check(browser,motion)
  } finally { await browser.close() }
}
main().catch(error => report.failures.push({error:error.message})).finally(() => {
  const file = path.join(output,'report.json')
  fs.writeFileSync(file, JSON.stringify(report,null,2)+'\n')
  console.log(report.runs.map(run => [run.reducedMotion,run.checks.length,run.frames.length]), file)
  if (report.failures.length) {
    console.error(report.failures)
    process.exitCode = 1
  }
})
