import React, {useRef, useLayoutEffect, useEffect} from 'react'
import {motion} from 'motion/react'
import {ShieldAlert, LoaderCircle} from 'lucide-react'
import {icons} from './layout.mjs'

const comfortable = () => !document.hidden && !matchMedia('(prefers-reduced-motion:reduce), (forced-colors:active)').matches
const clamp = n => Math.min(1,Math.max(0,n))

// A bounded, one-shot canvas. The dark capsule sheds its edge when a task releases
// the UI. Never infer a successful connection or a winner from a busy flag.
function dissolve(node) {
  if(!node || !comfortable())return
  const box=node.getBoundingClientRect()
  const el=document.createElement('canvas'), ctx=el.getContext('2d')
  if(!ctx)return
  const density=Math.min(2,devicePixelRatio)
  const pad=64, w=box.width+2*pad, h=box.height+2*pad
  el.className='ms-dust'
  el.ariaHidden='true'
  el.width=Math.ceil(w*density);el.height=Math.ceil(h*density)
  Object.assign(el.style,{width:w+'px',height:h+'px',left:(box.x-pad)+'px',top:(box.y-pad)+'px'})
  ctx.scale(density,density)
  const theme=getComputedStyle(document.documentElement)
  const colors=['--ink','--accent','--secondary'].map(n=>theme.getPropertyValue(n).trim())
  const motes=Array.from({length:48},(_,i)=>{
    const a=Math.PI*2*i/48, u=Math.cos(a), v=Math.sin(a)
    return { x:w/2+u*box.width*.48,y:h/2+v*box.height*.46,
      dx:u*(10+Math.random()*34)-6,dy:v*(9+Math.random()*23)-13,
      radius:.66+Math.random()*1.32, start:Math.random()*.2, color:colors[i%3]}
  })
  document.body.append(el)
  let id,timeout
  const end=()=>{cancelAnimationFrame(id);clearTimeout(timeout);el.remove()}
  const start=performance.now()
  function tick(now) {
    const t=clamp((now-start)/620)
    if(t===1 || !comfortable())return end()
    ctx.clearRect(0,0,w,h)
    for(const dot of motes){
      const f=clamp((t-dot.start)/(1-dot.start)),out=1-(1-f)**2
      ctx.fillStyle=dot.color
      ctx.globalAlpha=(1-f)**1.4*.84
      ctx.beginPath()
      ctx.arc(dot.x+dot.dx*out, dot.y+dot.dy*out+f*f*8,dot.radius*(1-f*.7),0,2*Math.PI)
      ctx.fill()
    }
    id=requestAnimationFrame(tick)
  }
  tick(start)
  timeout=setTimeout(end,790)
  return end
}

export function StatusIsland({v,label,reduced}) {
  const phase=v.checking?'checking':v.busy?'busy':v.recoveryPending?'recovery':'idle'
  const capsule=useRef(null), previous=useRef(phase)
  const sweep=v.fullSweep?.running?v.fullSweep:null
  const run=sweep || (v.round?.running?v.round:null)
  const pct=run?.total>0 ? Math.min(100,Math.floor((sweep?sweep.completed:run.rows.length)*100/run.total)) : null
  const name=phase==='recovery'?'待核验':phase==='checking'?'核验中':
    phase==='busy'?(sweep?.stage==='verify'?'核验中':sweep?.stage==='deep'?'深测':sweep?'快测':run?'测速中':'执行中'):label
  const title=phase==='idle'?(!v.settings.mode?'安全监控仅显示状态。要测速，请在设置中选择优选模式。':'当前工作模式'):
    phase==='recovery'?'恢复记录待核验':v.message||name
  useLayoutEffect(()=>{
    const old=previous.current
    previous.current=phase
    if(!reduced && old==='busy' && phase==='idle')return dissolve(capsule.current)
  },[phase,reduced])
  return <motion.span layout={reduced?false:'position'} className="mode ms-island" ref={capsule}
    title={title} data-phase={phase} transition={{type:'spring',stiffness:485,damping:31}}>
    <motion.i className="ms-island-shell" layout={!reduced} aria-hidden="true"
      transition={{type:'spring',stiffness:465,damping:29,mass:.84}}/>
    <i className={'dot m'+v.settings.mode} aria-hidden="true"/>
    {phase==='recovery'?<ShieldAlert size={icons.small}/>:phase==='checking'?<LoaderCircle size={icons.small} className="rotor"/>:
      phase==='busy'?<i aria-hidden="true" className="ms-wave"><i/><i/><i/><i/><i/></i>:null}
    <span key={name} className="ms-island-label">{name}</span>
    {phase==='busy'&&Number.isFinite(pct)&&sweep?.stage!=='verify'&&<b>{pct}%</b>}
  </motion.span>
}

// Theme changes are entirely local to the document. Rapid reversals, a hidden
// WebView or an older runtime must always land on the last requested palette.
export function useMirror(ready,dark,reduced) {
  useLayoutEffect(()=>{
    if(!ready)return
    const root=document.documentElement, next=dark?'dark':'light'
    const apply=()=>{root.dataset.theme=next}
    if(!root.dataset.theme || root.dataset.theme===next || reduced || !comfortable()) {apply();return}
    let current=true,transition,timeout
    const finish=()=>{
      if(!current)return
      current=false
      clearTimeout(timeout)
      apply()
      delete root.dataset.mirror
    }
    root.dataset.mirror=next
    try {
      if(document.startViewTransition) {
        transition=document.startViewTransition(()=>{if(current)apply()})
        transition.ready.catch(()=>{})
        transition.finished.then(finish,finish)
      }else apply()
    }catch{apply()}
    timeout=setTimeout(finish,transition?900:460)
    return ()=>{ current=false;clearTimeout(timeout);transition?.skipTransition();delete root.dataset.mirror }
  },[ready,dark,reduced])
}

// Rebound is tied to activation, never to merely passing the pointer over a target.
export function useFeedback(reduced) {
  useEffect(()=>{
    if(reduced)return
    const springs=new Map()
    function click(e){
      const button=e.target.closest?.('button:not(:disabled)')
      if(!button || !comfortable() || button.matches('.relay,.mst-rank-line,.mst-field button,.mst-weight button'))return
      const el=button.querySelector(':scope > svg') || button
      if(!el.animate || (el===button && !button.closest('.countryActions,.actions,.depth,.cityTop')))return
      springs.get(el)?.cancel()
      const isTab=button.hasAttribute('data-nav')
      const animation=el.animate(isTab ? [
        {scale:'.94'}, {scale:'1.015',offset:.58}, {scale:'1'}
      ] : [
        {scale:'.84 1.08'}, {scale:'1.15 .91',offset:.31},
        {scale:'.96 1.05',offset:.62}, {scale:'1 1'}
      ],{duration:isTab?190:310,easing:'cubic-bezier(.28,.62,.32,1)'})
      springs.set(el,animation)
      animation.onfinish=animation.oncancel=()=>{if(springs.get(el)===animation)springs.delete(el)}
    }
    document.addEventListener('click',click,true)
    return ()=>{document.removeEventListener('click',click,true);for(const a of springs.values())a.cancel();springs.clear()}
  },[reduced])
}
