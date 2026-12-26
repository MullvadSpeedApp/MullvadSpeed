import { icons, layout } from './layout.mjs'
import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { motion, useReducedMotion } from 'motion/react'
import { Check, ChevronDown, Monitor, Sun, Moon, Clock3, SlidersHorizontal } from 'lucide-react'

const themeIcons = { system:Monitor, light:Sun, dark:Moon, schedule:Clock3 }
const metrics = ['下载','稳定','上传','Ping']

// The pointer follows the download weight, including custom slider edits.
function Dial({ download }) {
  return <span className="mst-dial" aria-hidden="true">
    <svg viewBox="0 0 100 100" fill="none">
      <path d="M12.76 71.5 A43 43 0 1 1 87.24 71.5" stroke="currentColor" opacity=".14" strokeWidth="2" strokeLinecap="round"/>
      <path className="mst-dial-arc" d="M12.76 71.5 A43 43 0 1 1 87.24 71.5" pathLength="100"
        stroke="var(--graph)" strokeWidth="2" strokeLinecap="round" strokeDasharray={download+' 100'}/>
      {Array.from({length:31},(_,i)=>
        <path key={i} transform={'rotate('+(i*8-120)+' 50 50)'} d={i%5?'M50 10V14':'M50 10V19'}
          strokeWidth={i%5 ? 1.2:2.3} opacity={i%5 ? .52:.95} stroke="currentColor" strokeLinecap="round"/>)}
      <g className="mst-needle" style={{transform:'rotate('+(download*2.4-120)+'deg)'}}>
        <path d="M49.2 15Q50 13 50.8 15L52.5 54L50 60L47.5 54Z" fill="currentColor"/>
      </g>
      <circle cx="50" cy="50" r="5.6" fill="currentColor"/>
      <circle cx="50" cy="50" r="2.8" fill="#888e92"/>
      <path d="M42 76H58M46 81H54" strokeWidth="1.8" stroke="currentColor" opacity=".5" strokeLinecap="round"/>
    </svg>
  </span>
}

function Windows({ appearance }) {
  return <span className="mst-windows" data-look={appearance} aria-hidden="true">
    <i><Sun size={icons.status} strokeWidth={1.6}/></i>
    <i><Moon size={icons.status} strokeWidth={1.6}/></i>
  </span>
}

function ChoiceMark({ id, value, shares }) {
  if (id==='strategy' && shares) {
    let offset = 0
    return <svg className="mst-swatch" viewBox="0 0 32 32" aria-hidden="true">
      {shares.map((n,i)=>{
        const from=offset
        offset+=n
        return n>0 && <circle key={i} cx="16" cy="16" r="11.5" fill="none" strokeWidth="6"
          stroke={['var(--t-down)','var(--t-steady)','var(--t-upload)','var(--t-ping)'][i]}
          pathLength="100" strokeDasharray={n+' 100'} strokeDashoffset={-from} transform="rotate(-90 16 16)"/>
      })}
    </svg>
  }
  const Icon=themeIcons[value] || SlidersHorizontal
  return <Icon size={icons.status} strokeWidth={1.7} aria-hidden="true"/>
}

// Keep keyboard focus on the combobox. Merely exploring the list must never
// send a setting or grant permission. Portalling avoids the panel's scroll clip.
export default function PreferenceMenu({ id, label, selected, options, onChange, download, extended }) {
  const trigger=useRef(null), popup=useRef(null)
  const [cursor, setCursor]=useState(null)
  const reduce=useReducedMotion()
  const index=options.findIndex(([key])=>key===String(selected))
  const open=cursor!==null
  const listId=id+'-list'
  const active=Math.min(cursor??0,options.length-1)
  function select(i) {
    setCursor(null)
    trigger.current?.focus({preventScroll:true})
    const value=options[i][0]
    if (i!==index || value==='-1') onChange(value)
  }
  useLayoutEffect(()=>{
    if(!open)return
    const button=trigger.current, list=popup.current
    const position=()=>{
      const b=button.getBoundingClientRect()
      const w=list.offsetWidth, h=list.offsetHeight
      const {popupGap:gap, edge:margin}=layout
      const anchor=b.left+b.width/2
      const x=Math.max(margin,Math.min(innerWidth-w-margin,anchor-w/2))
      const below=b.bottom+gap, above=b.top-gap-h
      // With limited room, align the active option near the trigger.
      const y=below+h<=innerHeight-margin ? below : above>=margin ? above :
        Math.min(innerHeight-margin-h,Math.max(margin,b.top+b.height/2-h/2))
      list.style.left=x+'px'
      list.style.top=y+'px'
      list.style.transformOrigin=(anchor-x)+'px '+Math.max(0,Math.min(h,b.top+b.height/2-y))+'px'
    }
    const outside=e=>{
      if(!button.contains(e.target)&&!list.contains(e.target))setCursor(null)
    }
    const close=()=>setCursor(null)
    const scroller=button.closest('.ms-tools')
    position()
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    // Revealing the trigger may finish scrolling after its click, especially
    // at high DPI. Keep the popover anchored instead of dismissing it.
    scroller?.addEventListener('scroll',position,{passive:true})
    window.addEventListener('resize',position)
    window.addEventListener('blur',close)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      scroller?.removeEventListener('scroll',position)
      window.removeEventListener('resize',position)
      window.removeEventListener('blur',close)
    }
  },[open,options.length])
  useLayoutEffect(()=>{
    if(!open)return
    const list=popup.current, row=list.children[active]
    if(row.offsetTop<list.scrollTop)list.scrollTop=row.offsetTop
    if(row.offsetTop+row.offsetHeight>list.scrollTop+list.clientHeight)
      list.scrollTop=row.offsetTop+row.offsetHeight-list.clientHeight
  },[open,active])
  function keys(e) {
    if(e.isComposing)return
    if(e.key==='Tab'){setCursor(null);return}
    if(e.key==='Escape' && open)setCursor(null)
    else if(e.key==='Enter'||e.key===' '){
      if(!e.repeat)open?select(active):setCursor(Math.max(index,0))
    } else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      setCursor(!open?Math.max(index,0):Math.min(options.length-1,Math.max(0,active+(e.key==='ArrowDown'?1:-1))))
    } else if(e.key==='Home'||e.key==='End'){
      const i=e.key==='Home'?0:options.length-1
      if(open)setCursor(i)
      else select(i)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  function light(e) {
    if(reduce || e.pointerType!=='mouse')return
    const b=e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty('--glint-x',(e.clientX-b.left)+'px')
    e.currentTarget.style.setProperty('--glint-y',(e.clientY-b.top)+'px')
  }
  return <>
    <button id={id} type="button" role="combobox" aria-label={label} className="mst-pref-button"
        value={selected} aria-expanded={open} aria-controls={open?listId:undefined}
        aria-activedescendant={open?listId+'-'+active:undefined}
        aria-description={options[index]?.[1]} aria-haspopup="listbox"
        ref={trigger} onKeyDown={keys} onPointerMove={light}
        onClick={()=>setCursor(open?null:Math.max(index,0))}>
      <span className="mst-pref-label">{label}</span>
      <span className="mst-pref-value"><span key={selected}>{options[index]?.[1]}</span>
        <ChevronDown size={icons.action} strokeWidth={1.9} aria-hidden="true"/></span>
      {id==='strategy'?<Dial download={download}/>:<Windows appearance={selected}/>}
    </button>
    {open&&createPortal(<>
      <div className="mst-menu-veil" aria-hidden="true"/>
      <motion.div ref={popup} className="mst-flyout" id={listId} role="listbox" aria-label={label}
          data-kind={id} onPointerLeave={e=>{if(e.pointerType==='mouse')setCursor(Math.max(index,0))}}
          onMouseDown={e=>e.preventDefault()}
          initial={reduce?false:{opacity:0,scale:.945,rotateX:-5}}
          animate={{opacity:1,scale:1,rotateX:0}}
          transition={{type:'spring',stiffness:640,damping:35,mass:.58,opacity:{duration:.11}}}>
        {options.map(([key,name,shares],i)=>
          <div role="option" aria-selected={i===index} data-active={i===active} key={key}
              id={listId+'-'+i} data-value={key} onPointerMove={e=>{
                if(e.pointerType==='mouse' && i!==active && (e.movementX||e.movementY))setCursor(i)
              }} onClick={()=>select(i)}>
            <ChoiceMark id={id} value={key} shares={shares}/>
            <div><strong>{name}</strong>
              {shares&&<span>{shares.slice(0,extended?4:3).map((n,j)=>
                <span key={j}>{metrics[j]} {n}%</span>)}</span>}
            </div>
            {i===index&&<Check size={icons.action} strokeWidth={2.2} aria-hidden="true"/>}
          </div>)}
      </motion.div>
    </>,document.body)}
  </>
}
