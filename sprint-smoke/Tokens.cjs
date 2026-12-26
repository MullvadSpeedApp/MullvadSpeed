// Exercise the same validators that run before esbuild. No browser or host required.
const { test, before } = require('node:test')
const assert = require('node:assert/strict')
let checkCSS, checkUI
before(async () => {
  ({ checkCSS, checkUI } = await import('../Web/check-design.mjs'))
})

test('reject local lengths, including shorthand, variables, typography and sizing', () => {
  for (const css of [
    'margin-inline:-13px', 'padding:0 0.95rem', 'gap:clamp(2px,3vw,14px)',
    '--local:13px', 'font:600 15px sans-serif', 'font-size:1.3em',
    'min-width:calc(100% - 17px)', 'border-top-left-radius:7px',
    'height:27dvh', 'border-radius:50%', 'grid-template-columns:180px 1fr'
  ]) assert.match(checkCSS('.demo{'+css+'}', 'demo.css').join(), /demo\.css:1/, css)
})
test('reject unregistered breakpoints and invalid central scales', () => {
  for (const css of ['@media (min-width:713px){}','@container (width <= 367px){}','@media (620px < width){}'])
    assert.match(checkCSS(css, 'demo.css').join(), /未登记断点/)
  for (const css of ['--space-8:9px','--radius-13:13px','--type-17:17px','--size-55:55px'])
    assert.match(checkCSS(':root{'+css+'}', 'tokens.css').join(), /刻度未登记/)
})
test('reject local JSX and TypeScript overrides and DOM writes', () => {
  for (const source of [
    '<Icon size={17}/>', '<Icon size={dense ? 13 : icons.small}/>',
    '<button style={{padding:17}}/>', '<div style={{marginTop:-7}}/>',
    '<p style={{fontSize:"1.15rem"}}/>', '<button style={{borderRadius:"30%"}}/>',
    '<div style={{...{margin:13}}}/>','<section width="327" />', 'el.style.height = "27px"'
  ]) assert.match(checkUI('const el2 = '+source,'demo.jsx').join(), /demo\.jsx:1/, source)
  assert.ok(checkUI('const height=33, st={height}; const el=<div style={st}/>','demo.jsx').length)
  assert.ok(checkUI('const st={padding:13}; const el=<div style={{...st}}/>','demo.jsx').length)
  assert.deepEqual(checkUI('const st={margin:13}; function View(st){ return <div style={st}/> }','demo.jsx'), [])
  assert.ok(checkUI('const e:JSX.Element=<Icon size={17}/>','app.tsx').length)
})
test('allow tokens, fluid tracks, chart coordinates, zero and registered breakpoints', () => {
  assert.deepEqual(checkCSS('@media(max-width:700px){.a{margin:0;gap:var(--space-8);width:100%;grid-template-columns:minmax(0,1fr) auto;border-radius:var(--radius-pill)}}', 'demo.css'), [])
  assert.deepEqual(checkUI('<><Icon size={icons.small} /><div style={{margin:0,width:"100%",padding:"var(--space-8)"}}/><svg><motion.rect height="186" /></svg></>', 'demo.jsx'), [])
})
