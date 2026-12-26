import './tokens.css'
import { icons, layout } from './layout.mjs'
import React, {useState, useEffect, useRef, useLayoutEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {AnimatePresence, motion, MotionConfig, useReducedMotion} from 'motion/react'
import {MetalFx} from 'metal-fx'
import {BorderBeam} from 'border-beam'
import {SlidingNumber} from './vendor/sliding-number'
import {ArrowDown, ArrowUp, ArrowRight, ArrowLeft, ChartNoAxesColumn, Globe2, Settings2,
  ShieldCheck, ShieldAlert, ChevronRight, ChevronDown, Search, X, Pin, PinOff,
  Gauge, History, Check, ArrowUpRight, LoaderCircle, Square, Waves, Clock3, CalendarClock, Activity, HardDriveDownload} from 'lucide-react'
import logo from './logo.svg'
import './main.css'
import Earth from './Earth'
import {groupForKey} from './CountryLayer.mjs'
import {Settings, Logs, Rankings} from './Tools'
import {StatusIsland, useFeedback, useMirror} from './Feedback'
import './finish.css'

const bridge = window.chrome?.webview
const send = (type, extra={}) => bridge?.postMessage(JSON.stringify({type, ...extra}))
const modes = ['安全监控','手动优选','全自动优选']
const states = {connected:'已连接', connecting:'正在连接', disconnecting:'正在断开', disconnected:'未连接',error:'连接异常',unknown:'等待检测'}
const tabs = [['home','概览',Globe2],['ranking','排行',ChartNoAxesColumn],['logs','日志',History],['settings','设置',Settings2]]
const spring = {type:'spring',stiffness:350,damping:31,mass:.86}
const ms = (x) => x == null ? '—' : x.toFixed(1)
const fmt = date => date ? new Date(date).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '暂无记录'
const dataSize = n => n >= 1073741824 ? (n/1073741824).toFixed(2)+' GiB' : (n/1048576).toFixed(1)+' MiB'

// The host follows the Windows app preference. WebView's media query also covers
// the first frame and PCs without a per-user Personalize preference.
const appearance=matchMedia('(prefers-color-scheme: dark)')
const themeName=dark=>dark?'dark':'light'
const Palette=React.createContext(appearance.matches)
const ease=[.2,.72,.16,1]
const glide={duration:.14,ease}

function Header({v,tab,go,reduced}) {
  const mode=v.settings.mode
  return <header>
    <div className="brand"><img src={logo} alt=""/><b>MullvadSpeed</b></div>
    <nav aria-label="主导航">
      <span className="ms-lens" aria-hidden="true" style={{'--tab-index':tabs.findIndex(([key])=>key===tab)}}/>
      {tabs.map(([key,label,Icon])=><button key={key} aria-label={label} title={label}
        data-nav={key} aria-current={tab===key?'page':undefined} onClick={()=>go(key)}>
        <Icon size={icons.action}/><span>{label}</span>
      </button>)}
    </nav>
    <StatusIsland v={v} reduced={reduced} label={mode&&!v.settings.approval?'等待授权':modes[mode]}/>
  </header>
}

function Chart({values,id,detail=false,point}) {
  const reduced=useReducedMotion()
  const [size,measure]=useState(null)
  const trace=useRef(null)
  const drawing=values.length>=(detail?1:2)
  useLayoutEffect(()=>{
    const node=trace.current
    if(!node||!drawing)return
    const fit=()=>{
      const w=node.clientWidth,h=node.clientHeight
      if(w&&h)measure(old=>old?.w===w&&old.h===h?old:{w,h})
    }
    fit()
    const observer=new ResizeObserver(fit)
    observer.observe(node)
    return ()=>observer.disconnect()
  },[drawing])
  const w=size?.w??(detail?360:178), h=size?.h??(detail?90:40)
  if (!drawing)
    return <div className="trace collecting" title="正在收集速率样本"/>
  const max=Math.max(.001,...values)
  const step=w/Math.max(1,values.length-1)
  const points=values.map((n,i)=>[values.length===1?w/2:i*step,h-3-(h-9)*n/max])
  const d=points.map(([x,y],i)=>{
    if (!i) return 'M'+x+','+y
    const [a,b]=points[i-1],mid=(x+a)/2
    return 'C'+mid+','+b+' '+mid+','+y+' '+x+','+y
  }).join(' ')
  const transition={duration:reduced?0:.46,ease}
  const tip=points[point]||points.at(-1)
  // Animate only between paths with the same number of samples.
  const animatePath=detail||values.length===30
  return <svg ref={trace} className="trace" viewBox={'0 0 '+w+' '+h} preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
      <stop stopColor="currentColor" stopOpacity={detail ? .21 : .16}/><stop stopColor="currentColor" offset="1" stopOpacity="0"/>
    </linearGradient></defs>
    {points.length>1&&<motion.path initial={false} animate={{d:d+' L '+w+','+h+' L0,'+h+' Z'}} transition={animatePath?transition:{duration:0}} fill={'url(#'+id+')'}/>}
    <motion.path fill="none" stroke="currentColor" strokeWidth={detail?2:1.6} strokeLinecap="round"
      vectorEffect="non-scaling-stroke" initial={{pathLength:reduced?1:0,d}} animate={{pathLength:1,d}}
      transition={{pathLength:{duration:reduced?0:.62,ease},d:animatePath?transition:{duration:0}}}/>
    {detail&&points.map(([x,y],i)=><circle key={i} cx={x} cy={y} r="2.3" fill="currentColor"/>)}
    <motion.g initial={false} animate={{x:tip[0],y:tip[1]}} transition={detail?{duration:0}:transition}>
      <circle r={detail?7:5} fill="currentColor" opacity=".14"/>
      <circle r={detail?3.7:2.5} fill="currentColor"/>
    </motion.g>
  </svg>
}

function Rate({up,values,reduced}) {
  const n=values.at(-1)??0, Icon=up?ArrowUp:ArrowDown
  return <div className={up?'rate up':'rate'}>
    <div className="rateLabel"><Icon size={icons.small} strokeWidth={2.2}/>{up?'上传':'下载'}<span>Mbps</span></div>
    <div className={n>=1000?'digits wide':'digits'} aria-label={ms(n)+' Mbps'}>
      {reduced?ms(n):<SlidingNumber value={Number(n.toFixed(1))}/>}
    </div>
    <Chart values={values} id={up?'u':'d'}/>
  </div>
}

function Action({icon:Icon,children,busy=false,disabled=false,onClick,reduced}) {
  const [hover,setHover]=useState(false)
  const dark=React.useContext(Palette)
  function reflect(e) {
    if(reduced||disabled)return
    const box=e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty('--light',((e.clientX-box.left)/box.width*100)+'%')
  }
  const child=<button type="button" className={'primary'+(busy?' stop':'')}
    disabled={disabled} onClick={onClick} onPointerMove={reflect}
    onPointerEnter={()=>setHover(true)} onPointerLeave={()=>setHover(false)}
    onPointerCancel={()=>setHover(false)}>
    <Icon size={icons.action}/><span>{children}</span>
  </button>
  if(disabled||reduced)return child
  if(busy)return <BorderBeam theme={themeName(dark)} colorVariant={dark?'gold':'forest'} borderRadius={layout.beamRadius} duration={2.4}>{child}</BorderBeam>
  return <MetalFx normalizeHostStyles={false} preset="silver" theme={themeName(dark)}
    strength={.84} paused={!hover} className="rim">{child}</MetalFx>
}

function SearchCities({cities,nearby,choose,close,preview,active}) {
  const [query,setQuery]=useState(''), [index,setIndex]=useState(-1), [pointed,pointTo]=useState(-1)
  const needle=query.trim().toLowerCase(), local=!needle && nearby.length>0
  const rows=local?nearby.map(k=>cities.find(c=>c.key===k)).filter(Boolean):
    cities.filter(c=>cityTerms(c).toLowerCase().includes(needle))
  const selection=pointed>=0?pointed:index
  const current=Math.min(Math.max(0,selection),rows.length-1)
  const key=(local||needle||selection>=0)?rows[current]?.key:undefined
  const box=useRef(null), list=useRef(null)
  useEffect(()=>{
    const outside=e=>{if(!box.current?.contains(e.target)&&!e.target.closest('.planet'))close()}
    window.addEventListener('pointerdown',outside)
    return ()=>window.removeEventListener('pointerdown',outside)
  },[close])
  useEffect(()=>{
    if(!key || pointed<0){preview(key||null);return}
    // Only a deliberate hover moves the globe. The row itself reacts immediately.
    const t=setTimeout(()=>preview(key),90)
    return ()=>clearTimeout(t)
  },[key,pointed,preview])
  function keys(e) {
    if(e.nativeEvent.isComposing || e.keyCode===229)return
    if(e.key==='Escape'){e.preventDefault();close();return}
    if(e.target.tagName!=='INPUT'||!rows.length)return
    if(e.key==='Enter'){e.preventDefault();if(key)choose(rows[current]);return}
    if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return
    e.preventDefault()
    const next=!key?(e.key==='ArrowDown'?0:rows.length-1):(current+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length
    pointTo(-1);setIndex(next)
    list.current.children[next]?.scrollIntoView({block:'nearest'})
  }
  return <div ref={box} role="dialog" aria-label="搜索城市" className="finder" onKeyDown={keys}>
    <div className="searchField"><button type="button" aria-label="返回概览" title="返回概览 (Esc)" onClick={close}><ArrowLeft size={icons.action}/></button><input autoFocus type="text" role="combobox" value={query} placeholder="国家、城市或代码" aria-label="搜索城市" aria-controls="city-list" aria-expanded="true" aria-activedescendant={key&&'option-'+key}
      onChange={e=>{setQuery(e.target.value);setIndex(-1);pointTo(-1);list.current.scrollTop=0}}/>{query&&<button aria-label="清空搜索" onClick={()=>{setQuery('');setIndex(-1);pointTo(-1);list.current.scrollTop=0;box.current.querySelector('input').focus()}}><X size={icons.small}/></button>}</div>
    <div className="matches"><b>{local?'附近城市':needle?'搜索结果':'全部城市'} · {rows.length}</b><small>↑ ↓ 预览　Enter 查看节点</small></div>
    <section ref={list} onPointerLeave={()=>pointTo(-1)} onPointerCancel={()=>pointTo(-1)} onScroll={()=>pointTo(-1)} id="city-list" role="listbox" aria-label="城市">{rows.map((c,i)=>
      <button key={c.key} role="option" tabIndex={-1} aria-selected={key===c.key} id={'option-'+c.key} onPointerMove={e=>{if(e.pointerType==='mouse'&&pointed!==i)pointTo(i)}} onClick={()=>choose(c)}>
        <b>{c.name}{c.key===active&&<i className="dot" title="当前出口"/>}</b><span>{c.country} · {c.code}</span><small>{c.count} 个节点</small><ChevronRight size={icons.tiny}/>
      </button>)}{!rows.length&&<p role="status">未找到城市</p>}</section>
  </div>
}
const relayCode=c=>c.key.split('-')[0]
const countryCode=c=>groupForKey(c.key)
const regionTerms={hk:'香港 hong kong',mo:'澳门 澳門 macao macau',tw:'台湾 臺灣 台灣 taiwan'}
const cityTerms=c=>[c.name,c.code,c.country,c.key,regionTerms[relayCode(c)],countryCode(c)==='cn'?'中国 china cn':''].join(' ')
const chineseRegions=new Intl.DisplayNames(['zh-CN'],{type:'region'})
const englishRegions=new Intl.DisplayNames(['en'],{type:'region'})
function Regions({v,selected,onSelect,choose,preview,close,canConnect,mapPicked}) {
  const [query,setQuery]=useState('')
  const panel=useRef(null), list=useRef(null)
  const countries=new Map()
  for(const city of v.cities){
    const id=countryCode(city)
    if(!/^[a-z]{2}$/.test(id))continue
    if(!countries.has(id))countries.set(id,{id,name:id==='cn'?'中国':city.country,count:0,cities:[]})
    const group=countries.get(id)
    group.count+=city.count
    group.cities.push(city)
  }
  const group=countries.get(selected)||(selected?{id:selected,name:chineseRegions.of(selected.toUpperCase()),cities:[],count:0}:null)
  const anchor=row=>row.cities.find(c=>c.key===v.active)||row.cities[0]
  const needle=query.trim().toLowerCase()
  const rows=Array.from(countries.values()).filter(g=>!needle||g.id===needle||
    [g.name,englishRegions.of(g.id.toUpperCase()),...g.cities.map(cityTerms)]
      .join(' ').toLowerCase().includes(needle))
    .sort((a,b)=>Number(countryCode(anchor(b))===groupForKey(v.active))-Number(countryCode(anchor(a))===groupForKey(v.active))||
      a.name.localeCompare(b.name,'zh-Hans-CN'))
  const focusKey=group&&!mapPicked?anchor(group)?.key:null
  useEffect(()=>{
    const outside=e=>{if(!panel.current?.contains(e.target)&&!e.target.closest('.planet'))close()}
    window.addEventListener('pointerdown',outside)
    return ()=>window.removeEventListener('pointerdown',outside)
  },[close])
  useLayoutEffect(()=>{
    preview(focusKey)
    list.current.scrollTop=0
    panel.current.querySelector(group?'.regionBack':'input')?.focus({preventScroll:true})
  },[selected,focusKey,mapPicked])
  const back=()=>{if(group)onSelect('');else close()}
  function keys(e){
    if(e.nativeEvent.isComposing)return
    if(e.key==='Escape'){e.preventDefault();back();return}
    if(e.key==='Enter'&&e.target.tagName==='INPUT'&&rows.length){e.preventDefault();onSelect(rows[0].id);return}
    if(!['ArrowDown','ArrowUp'].includes(e.key))return
    const buttons=[...list.current.querySelectorAll('[data-country],[data-open-city]')]
    if(!buttons.length)return
    e.preventDefault()
    const i=buttons.indexOf(e.target)
    const next=i<0?(e.key==='ArrowDown'?0:buttons.length-1):(i+buttons.length+(e.key==='ArrowDown'?1:-1))%buttons.length
    buttons[next].focus({preventScroll:true})
    buttons[next].scrollIntoView({block:'nearest'})
  }
  // A combined group is a sweep scope, never a fabricated CLI selector.
  const nativeCodes=new Set(group?.cities.map(relayCode))
  const direct=nativeCodes.size===1?relayCode(group.cities[0]):null
  const connect=(country,city='')=>{if(canConnect&&nativeCodes.has(country))send('region',{country,city})}
  return <div className="finder regions" role="dialog" aria-label="国家或地区" ref={panel} onKeyDown={keys}>
    <div className="searchField">
      <button type="button" className="regionBack" aria-label={group?'返回国家或地区':'返回概览'} onClick={back}><ArrowLeft size={icons.action}/></button>
      {group?<><strong>{group.name}</strong><small>{group.cities.length} 个城市 · {group.count} 个节点</small></>:
        <><input aria-label="搜索国家或地区" placeholder="搜索国家或地区" value={query} onChange={e=>{setQuery(e.target.value);list.current.scrollTop=0}}/>
          </>}
      {!group&&query?<button aria-label="清空搜索" onClick={()=>{setQuery('');panel.current.querySelector('input').focus()}}><X size={icons.small}/></button>:group&&<button type="button" aria-label="关闭" onClick={close}><X size={icons.small}/></button>}
    </div>
    {group?(group.count===0?null:canConnect?<div className="countryActions">
      {direct&&<button type="button" className="regionConnect" onClick={()=>connect(direct)} aria-haspopup="dialog" title="由 Mullvad 分配节点">
        <Globe2 size={icons.small}/><b>连接至{direct===group.id?group.name:regionTerms[direct].split(' ')[0]}</b>
      </button>}
      <button type="button" className="countrySweep" style={direct?undefined:{gridColumn:"1 / -1"}} aria-haspopup="dialog" aria-label={'只测'+group.name+'并优选'}
        title={'快测'+group.name+'全部可用节点，再深测前 10 名并自动优选'} onClick={()=>send('countrySweep',{country:group.id})}>
        <Gauge size={icons.small}/>区内测速优选
      </button>
    </div>:<div className="matches">{v.recoveryPending?'恢复记录待核验':v.settings.pinnedHostname?'已固定节点':!v.compatible?'正在等待 Mullvad 接口':'启用手动或全自动优选后可连接和测速'}</div>):
    <div className="matches"><b>国家或地区 · {rows.length}</b><small>城市 / 节点</small></div>}
    <section key={group?.id||'world'} ref={list} aria-label={group?'城市':'国家或地区列表'} onPointerLeave={()=>preview(focusKey)}>
      {!group?rows.map(g=><button key={g.id} data-country={g.id} onClick={()=>onSelect(g.id)}
        onPointerEnter={e=>{if(e.pointerType==='mouse')preview(anchor(g).key)}} onFocus={()=>preview(anchor(g).key)}>
        <span className="regionCode">{g.id.toUpperCase()}</span><b>{g.name}{g.cities.some(c=>c.key===v.active)&&<i className="dot" title="当前出口"/>}</b>
        <small>{g.cities.length} / {g.count}</small><ChevronRight size={icons.tiny}/></button>):
        group.cities.map(c=><div className="regionCity" key={c.key} onPointerEnter={()=>preview(c.key)} onFocus={()=>preview(c.key)}>
          <button data-open-city={c.key} onClick={()=>choose(c)} title={'查看'+c.name+'节点'}>
            <b>{c.name}{c.key===v.active&&<i className="dot" title="当前出口"/>}</b>
            <span>{c.code}</span><small>{c.count} 个节点</small><ChevronRight size={icons.tiny}/>
          </button>
          {canConnect&&<button data-connect-city={c.key} aria-haspopup="dialog" aria-label={'连接至'+c.name}
            onClick={()=>connect(relayCode(c),c.key.split('-')[1])}>连接</button>}
        </div>)}
      {group&&!group.count&&<p className="noRelays" role="status">该地区暂无符合当前条件的节点</p>}
      {!group&&!rows.length&&<p role="status">未找到国家或地区</p>}
    </section>
  </div>
}

function SweepStatus({sweep,cities}) {
  const {stage,running,total,completed,valid,skipped,node,leader,bestScore,quickTotal,quickValid}=sweep
  const quick=stage==='quick', measuring=quick||stage==='deep'
  const stopped=!running&&stage!=='done'
  const code=sweep.countryCode
  const place=code==='cn'?'中国':code?(cities.find(c=>countryCode(c)===code)?.country||chineseRegions.of(code.toUpperCase())):''
  const phase=quick?(place?'快测':'全球快测'):stage==='deep'?(total?'前 '+total+' 深测':'深测'):
    stage==='verify'?'核验最佳节点':stage==='done'?(place?'优选已完成':'全量测速已完成'):'全量测速'
  const scored=!quick&&valid>0&&leader&&Number.isFinite(bestScore)
  return <section className="sweepStatus" data-stage={stage} data-running={running} aria-label={running?'全量测速中':'全量测速结果'}>
    <div key={stage} className="sweepHead">
      <strong>{place&&place+' · '}{phase}{stopped?'已中止':''}{measuring&&' '+completed+' / '+total}</strong>
      <span>有效 {valid} · 跳过 {skipped}</span>
    </div>
    {running&&measuring&&total>0&&<div key={stage} className="sweepTrack" role="progressbar" aria-label="全量测速进度"
      aria-valuemin={0} aria-valuenow={completed} aria-valuemax={total} aria-valuetext={(place?place+' ':'')+phase+' '+completed+' / '+total}>
      <span style={{transform:'scaleX('+Math.min(1,completed/total)+')'}}/>
    </div>}
    {running&&measuring&&node&&<div><span>当前节点</span><b>{node}</b></div>}
    {quick?<div role="status">{stopped?'未进入深测':'双源快测，下载均速前 10 名进入深测'}</div>:<>
      <div>快测有效 {quickValid} / {quickTotal}{!measuring&&' · 深测 '+completed+' / '+total}</div>
      <div role="status">{scored?<><span>{stopped?'中止前最高':stage==='verify'?'待核验':running?'当前最佳':'本轮最佳'}</span>
        <b>{leader}</b><strong>{ms(bestScore)} 分</strong></>:
        running&&stage==='deep'?'等待深测结果':'暂无有效结果'}</div>
    </>}
  </section>
}

function Home({v,rates,reduced,camera}) {
  const dark=React.useContext(Palette)
  const [region,setRegion]=useState(null)
  const [mapPicked,fromGlobe]=useState(false)
  const regions=region!==null
  const selectCountry=(code,map=false)=>{
    if(lock||!(/^[a-z]{2}$/.test(code)||code===''))return
    highlight(null);search(null);fromGlobe(map);setRegion(code)
  }
  const [finder,search]=useState(null), [preview,highlight]=useState(null)
  const active=v.cities.find(c=>c.key===v.active)
  const panel=useRef(null)
  const closeFinder=()=>{
    const restore=document.activeElement?.closest('.finder')
    highlight(null);search(null);setRegion(null)
    if(restore||regions)requestAnimationFrame(()=>panel.current?.querySelector(regions?'.regionLaunch':'.browse')?.focus({preventScroll:true}))
  }
  const openFinder=nearby=>{
    if(lock)return
    if(regions&&nearby.length&&nearby.every(k=>groupForKey(k)===groupForKey(nearby[0]))){
      fromGlobe(false);setRegion(groupForKey(nearby[0]));highlight(nearby[0]);return
    }
    setRegion(null);highlight(null);search(nearby)
  }
  const choose=c=>{
    if(lock||!c||!v.cities.some(row=>row.key===c.key))return
    // Only the first click can consume this mounted globe, including during the exit animation.
    if(!camera.current?.select)return
    camera.current.select(c)
    send('city',{key:c.key})
  }
  const state=v.state?.toLowerCase(), connected=state==='connected'||state==='已连接'
  const label=states[state]||v.state||'等待检测', pin=v.settings.pinnedHostname
  const manual=v.settings.mode>0&&v.settings.approval
  const lock=v.busy||v.checking
  useEffect(()=>{
    if(lock){highlight(null);search(null);setRegion(null);return}
    const shortcut=e=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
        e.preventDefault()
        if(finder)closeFinder()
        else openFinder([])
      }else if(finder&&e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing)closeFinder()
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[lock,finder,regions,region])
  const isRecover=v.checking||(v.recoveryPending&&!v.busy)
  const canTest=manual&&!pin&&v.compatible
  const showActions=isRecover||lock||canTest
  const showSweep=v.fullSweep&&!isRecover&&(v.fullSweep.running?v.busy:canTest&&!lock)
  const metrics=[['上次测速',fmt(v.lastRun),Clock3],['下次评估',v.nextRun?fmt(v.nextRun):v.settings.mode===2?'等待调度':'未安排',CalendarClock],['累计测速流量',dataSize(v.totalBytes),HardDriveDownload]]
  const title=active?.name||'Mullvad VPN'
  const status=isRecover?(v.checking?'正在核验原连接及保护设置':manual?'恢复记录待核验':'切换节点前需核验原连接'):
    v.busy?v.message:pin?'已固定 '+pin:!v.compatible?'正在等待 Mullvad 接口可用':
    !manual?(v.settings.mode?'请在设置中确认优选授权。':''):v.automationStatus||v.message
  const latest=v.message&&v.message!==status
  return <div ref={panel} data-home className={v.busy&&!v.checking?"home testing":"home"}>
    <section className="hero">
      <div className="side-panel">
      {regions?<Regions v={v} selected={region} onSelect={selectCountry} mapPicked={mapPicked} choose={choose} close={closeFinder} preview={highlight}
        canConnect={canTest&&!lock&&!isRecover&&connected}/>:finder?<SearchCities key={finder.join('/')} cities={v.cities} nearby={finder} active={active?.key} choose={choose} close={closeFinder} preview={highlight}/>:
        <div className="placebar"><button className="browse" type="button" disabled={lock} aria-label="搜索城市" aria-haspopup="dialog" aria-keyshortcuts="Control+k"
          title={lock?'任务完成后可搜索城市':'搜索城市 (Ctrl + K)'} onClick={()=>openFinder([])}>
          <Search size={icons.action} strokeWidth={1.8}/><span>搜索城市</span><kbd>Ctrl K</kbd>
        </button><button type="button" aria-label="选择国家或地区" className="regionLaunch" disabled={lock} aria-haspopup="dialog"
          onClick={()=>selectCountry('')}>国家或地区<ChevronDown size={icons.tiny}/></button></div>}
      <motion.div className={'summary'+(finder||regions?' covered':'')} inert={finder||regions?'':undefined} initial={reduced?false:{y:9,opacity:0}} animate={{y:0,opacity:1}} transition={{duration:.19,ease}}>
        <div className={'connection'+(connected?' ok':'')}>{connected?<ShieldCheck size={icons.status}/>:<ShieldAlert size={icons.status}/>} {label}</div>
        <button className="location" data-city={active?.key} disabled={!active||lock} onClick={()=>choose(active)}>
          <motion.h1 key={title} initial={reduced?false:{opacity:0,y:7}} animate={{opacity:1,y:0}} transition={spring} className={title.length>7?'long':title.length>4?'medium':''}>{title}</motion.h1>
          {active&&<span className="goCity"><ArrowUpRight size={icons.status} strokeWidth={1.7}/></span>}
        </button>
        <div className="caption">{active&&<span>{active.country}</span>}<span>{v.node||'暂无节点'}</span>{pin&&<Pin size={icons.small} aria-label={'固定 '+pin}/>}</div>
        <div className="rates">
          <Rate values={rates.map(r=>r[0])} reduced={reduced}/><Rate up values={rates.map(r=>r[1])} reduced={reduced}/>
        </div>
        {showActions&&<div className="actions">
          {isRecover?<><Action icon={ShieldCheck} reduced={reduced} disabled={lock} onClick={()=>send('verify')}>{v.checking?'正在核验':'只读核验恢复记录'}</Action>
            {manual&&<button className="soft" disabled={lock||!v.compatible} onClick={()=>send('restore')}>尝试恢复</button>}</>:
          v.busy?<Action icon={Square} busy reduced={reduced} onClick={()=>send('cancel')}>停止任务</Action>:
          <><Action icon={Gauge} reduced={reduced} onClick={()=>send('global')}>一键测速并优选</Action>
            <button type="button" className="soft sweepAction" aria-label="全量测速" aria-haspopup="dialog"
              title="全球节点双源快测，按下载均速选前 10 名深测，再按深测综合评分优选。确认后将多次切换连接，耗时和流量较多。"
              onClick={()=>send('sweep')}><Globe2 size={icons.small} aria-hidden/>全量测速</button></>}
        </div>}
        {showSweep&&<SweepStatus sweep={v.fullSweep} cities={v.cities}/>}
        {status&&<div className="statusNote" title={status}>{lock?<LoaderCircle size={icons.small} className="rotor"/>:null}<span>{status}</span></div>}
      </motion.div>
      </div>
      <motion.div className="planet" initial={reduced?false:{scale:.94,opacity:0}} animate={{scale:1,opacity:1}} transition={{duration:.32,ease}}>
        <Earth dark={dark} cities={v.cities} active={active} locked={lock} region={regions?(region||groupForKey(preview)):null}
          selectedCountry={region||null} onCountry={code=>selectCountry(code,true)}
          onCity={regions?c=>{fromGlobe(false);setRegion(countryCode(c));highlight(c.key)}:choose} reduced={reduced}
          camera={camera} preview={finder||regions?preview:null} onNearby={openFinder} onClear={finder||regions?closeFinder:null}/>
      </motion.div>
    </section>
    <footer className="overviewFoot">
      {metrics.map(([k,t,Icon],i)=><div key={k} title={i===2?'近 6 小时 '+dataSize(v.windowBytes)+' / '+v.settings.budgetMiB+' MiB':t}>
        <span><Icon aria-hidden="true" size={icons.tiny}/>{k}</span><strong>{t}</strong></div>)}
      <div className="events" title={latest?v.message:undefined}><span><Activity aria-hidden="true" size={icons.tiny}/>{latest?'最新动态':'近 6 小时测速用量'}</span>
        <strong>{latest?v.message:dataSize(v.windowBytes)+' / '+v.settings.budgetMiB+' MiB'}</strong></div>
    </footer>
  </div>
}

function HistoryPanel({row,v,reduced}) {
  const hist=row.history||[], current=hist.filter(r=>r.valid&&r.sameNetwork)
  const [depth,setDepth]=useState(null)
  const deep=depth??current[0]?.deep
  const valid=current.filter(r=>r.deep===deep).slice(0,24).reverse()
  const blockedByPin=v.settings.pinnedHostname&&v.settings.pinnedHostname!==row.host
  const [point,setPoint]=useState(null)
  const seek=e=>{
    const rect=e.currentTarget.getBoundingClientRect()
    const p=Math.max(0,Math.min(1,(e.clientX-rect.left)/Math.max(rect.width,1)))
    setPoint(Math.round(p*(valid.length-1)))
  }
  const last=valid[point]||valid.at(-1), pinned=v.settings.pinnedHostname===row.host
  const canAct=!v.busy&&!v.recoveryPending&&!v.checking&&v.compatible
  return <aside className="detail glass">
    <div className="hostTitle"><div><strong>{row.host}</strong><p>{row.provider} · {row.owned?'自有服务器':'租用服务器'}</p></div>
      {v.extended&&<button className="pinBtn" title={pinned?'解除固定':'固定此节点'} aria-label={pinned?'解除固定':'固定此节点'} aria-pressed={pinned} disabled={!canAct} onClick={()=>send('pin',{host:pinned?'':row.host})}>{pinned?<PinOff size={icons.action}/>:<Pin size={icons.action}/>}</button>}</div>
    <div className="histTitle"><span>当前网络 · 下载历史</span>
      <div className="depth">{[false,true].map(d=><button key={String(d)} disabled={!current.some(r=>r.deep===d)} aria-pressed={deep===d} onClick={()=>{setPoint(null);setDepth(d)}}>{d?'深测':'快测'}</button>)}</div></div>
    {last?<><strong className="reading"><span>{ms(last.meanMbps)} <small>Mbps</small></span><small>{fmt(last.at)}</small></strong>
      <div className="histTrace" tabIndex={0} role="slider" aria-label="下载历史" aria-valuemin={1} aria-valuemax={valid.length}
        aria-valuenow={(point??valid.length-1)+1} aria-valuetext={fmt(last.at)+' · '+ms(last.meanMbps)+' Mbps'}
        onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setPoint(Math.max(0,Math.min(valid.length-1,(point??valid.length-1)+(e.key==='ArrowLeft'?-1:1))))}}}
        onPointerDown={seek} onPointerMove={seek} onPointerCancel={()=>setPoint(null)}
        onPointerLeave={e=>{if(e.pointerType!=='touch')setPoint(null)}} onBlur={()=>setPoint(null)}>
        <Chart key={String(deep)+row.host+valid.length} detail point={point} values={valid.map(d=>d.meanMbps)} id="history"/>
        {point!=null&&valid.length>1&&<i style={{left:point*100/(valid.length-1)+'%'}}/>}
      </div><div className="mini"><span title="下载速率的第 10 百分位数">P10 <b>{ms(last.p10Mbps)}</b></span><span>上传 <b>{ms(last.uploadMbps)}</b></span>{v.extended&&<span>Ping <b>{ms(last.ping?.medianMs)} ms</b></span>}</div></>:
      <div className="noHist"><Waves size={icons.empty}/>当前网络暂无有效测速</div>}
    {hist.length>0&&<details><summary>全部记录 · {hist.length}</summary>
      {hist.map((r,i)=><p key={i} className="archive" title={r.valid?'下载 '+ms(r.meanMbps)+' · P10 '+ms(r.p10Mbps)+' · 上传 '+ms(r.uploadMbps)+' Mbps':'本次未取得有效样本'}><span>{fmt(r.at)} · {r.sameNetwork?'当前':'其他'} · {r.deep?'深测':'快测'}</span><b>{r.valid?ms(r.meanMbps):'失败'}</b></p>)}</details>}
    <div className="detailActions"><Action icon={v.node===row.host?Check:ArrowRight} reduced={reduced} disabled={!canAct||!!blockedByPin||v.node===row.host} onClick={()=>send('switch',{host:row.host})}>{v.node===row.host?'当前节点':'切换到此节点'}</Action>
    <p>{v.busy?'任务结束后可手动选择节点':blockedByPin?'请先到设置中解除固定':v.recoveryPending?'请先返回概览核验恢复记录':v.node===row.host?'正在使用此节点':'确认后才会切换，连接可能短暂中断'}</p></div>
  </aside>
}
function City({v,go,reduced}) {
  const city=v.cities.find(c=>c.key===v.city), round=v.round
  const [host,select]=useState(''), [filter,setFilter]=useState('')
  const current=round?.running, weighted=round?.pingWeight>0
  const rank=row=>weighted?row.result?.weightedScore:row.speed
  const rows=(v.relays||[]).map(r=>{
    const result=round?.rows.find(x=>x.hostname===r.host)
    const latest=r.history?.find(h=>h.valid&&h.sameNetwork)??r.history?.find(h=>h.valid)
    return {...r,result,latest,speed:round?result?.mbps:latest?.meanMbps,ping:round?result?.ping:latest?.ping}
  }).sort((a,b)=>(rank(b)??-1)-(rank(a)??-1)||(b.speed??-1)-(a.speed??-1)||a.host.localeCompare(b.host))
  const shown=rows.filter(r=>(r.host+' '+r.provider).toLowerCase().includes(filter.trim().toLowerCase()))
  const row=shown.find(r=>r.host===host)||shown.find(r=>r.host===v.node)||shown[0]
  useEffect(()=>{ if (!host && row) select(row.host) },[host,row])
  const max=Math.max(1,...rows.map(r=>r.speed||0)), done=round?.rows.length||0
  const detail=useRef(null), container=useRef(null)
  useEffect(()=>{
    const back=e=>{
      if(e.key!=='Escape'||e.isComposing||e.defaultPrevented)return
      e.preventDefault()
      if(filter)setFilter('')
      else go('home')
    }
    window.addEventListener('keydown',back)
    return ()=>window.removeEventListener('keydown',back)
  },[filter,go])
  function pickRow(item) {
    select(item.host)
    if(innerWidth<=layout.stackedCity)requestAnimationFrame(()=>{
      const parent=container.current, el=detail.current
      if(parent&&el)parent.scrollTo({top:el.getBoundingClientRect().top-parent.getBoundingClientRect().top+parent.scrollTop-layout.popupGap,behavior:reduced?'instant':'smooth'})
    })
  }
  return <div className="city" data-detail>
    <div className="cityTop">
      <button className="back glass" data-back onClick={()=>go('home')} aria-label="返回地球"><ArrowLeft size={icons.status}/></button>
      <div><h2>{city?.name||'城市节点'}</h2><span>{city?.country} · {rows.length} 个节点</span></div>
      <div className="cityAction">
      {v.busy&&!v.checking?<Action reduced={reduced} busy icon={Square} onClick={()=>send('cancel')}>停止任务</Action>:
      <Action reduced={reduced} icon={Gauge} disabled={!rows.length||v.checking||v.recoveryPending||!v.compatible||!!v.settings.pinnedHostname} onClick={()=>send('probe')}>只测这个城市</Action>}</div>
    </div>
    {current&&<div className="progress" role="progressbar" aria-label="城市测速进度" aria-valuemax={round.total} aria-valuenow={done}><motion.span initial={reduced?false:{scaleX:0}} animate={{scaleX:done/Math.max(1,round.total)}} transition={reduced?{duration:0}:spring}/></div>}
    <div className="cityMain" ref={container}>
      <div className="relayList">
        <div className="toolbar"><label><Search size={icons.small}/><input type="search" placeholder="节点或供应商" value={filter} onChange={e=>setFilter(e.target.value)} aria-label="筛选节点"/></label>
        <span>{current?<><LoaderCircle size={icons.tiny} className="rotor"/>{done} / {round.total}</>:round?(weighted?'加权排名':'本轮下载'):'历史下载'} · Mbps</span></div>
        <section>{shown.map((r,i)=><motion.button layout={reduced?false:'position'} data-host={r.host} className="relay" key={r.host} transition={spring}
          onClick={()=>pickRow(r)} aria-pressed={r===row}>
          {r===row&&<motion.span className="selection" transition={glide} layoutId="relaySelected"/>}
          <span className="index">{rank(r)!=null?String(rows.indexOf(r)+1).padStart(2,'0'):'–'}</span>
          <div className="name"><b>{r.host} {r.host===v.node&&<i className="dot" title="当前节点"/>}{v.settings.pinnedHostname===r.host&&<Pin size={icons.tiny}/>}</b><small>{r.provider}{!round&&r.latest&&!r.latest.sameNetwork?' · 其他网络':''}{r.ping?.medianMs!=null?' · '+ms(r.ping.medianMs)+' ms':''}</small></div>
          <div className={r.speed==null?'bar pending':'bar'}><motion.i animate={{scaleX:(r.speed||0)/max}} initial={reduced?false:{scaleX:0}} transition={reduced?{duration:0}:{...spring,delay:Math.min(i,6)*.016}}/></div>
          <div className="speed" title={round?r.result?.status:r.latest?fmt(r.latest.at)+(r.latest.deep?' · 深测':' · 快测')+(r.latest.sameNetwork?' · 当前网络':' · 其他网络'):'未测'}>{r.speed!=null?<motion.span key={r.speed} initial={reduced?false:{opacity:.3,y:3}} animate={{opacity:1,y:0}}>{ms(r.speed)}</motion.span>:<small>{r.result?.status||(current?'待测':'未测')}</small>}{weighted&&<small>{ms(rank(r))} 分</small>}</div>
          <ChevronRight size={icons.small}/>
        </motion.button>)}{!shown.length&&<p className="empty">没有匹配的节点</p>}</section>
      </div>
      <div className="sheet" ref={detail}>{row&&<HistoryPanel key={row.host} row={row} v={v} reduced={reduced}/>}</div>
    </div>
    <div className="note" role="status" title={v.message}>
      <span>{v.busy?v.message:v.recoveryPending?'请先返回概览核验恢复记录':v.settings.pinnedHostname?'已固定 '+v.settings.pinnedHostname+'，解除固定后可以测速':round?'本轮测速 · '+fmt(round.at):'测速将依次切换节点，结束后尝试恢复原连接。'}</span>
      {!v.busy&&v.message&&<span className="cityMessage" title={v.message}>{v.message}</span>}
    </div>
  </div>
}

function App() {
  const camera=useRef(null)
  const parameterEdits=useRef(null)
  const [system,systemTo]=useState(appearance.matches)
  const [v,view]=useState(null), [tab,tabTo]=useState('home'), [toast,say]=useState('')
  const [rates,setRates]=useState([]), reduced=useReducedMotion()
  const dark=v?.dark??system
  const ready=!!v
  useMirror(ready,dark,reduced)
  useFeedback(reduced)
  useEffect(()=>{
    const onChange=e=>systemTo(e.matches)
    appearance.addEventListener("change",onChange)
    let previousNode,stamp=0, timer
    const receive=({data:d})=>{
      if(d.type==='toast'){say(d.message);clearTimeout(timer);timer=setTimeout(()=>say(''),3800);return}
      if(d.type!=='snapshot')return
      view(d)
      const reset=previousNode!==d.node, now=Date.now()
      if (reset||!stamp||now<stamp||now-stamp>=800) {
        setRates(old=>[...(reset?[]:old.slice(-29)),[d.downMbps||0,d.upMbps||0]])
        previousNode=d.node; stamp=now
      }
    }
    if(!bridge)return ()=>appearance.removeEventListener('change',onChange)
    bridge.addEventListener('message',receive)
    send('ready')
    return ()=>{appearance.removeEventListener("change",onChange);clearTimeout(timer);bridge.removeEventListener('message',receive)}
  },[])
  if(!v)return <div className="ms-boot" role="status"><img alt="" src={logo}/><b>MullvadSpeed</b><span>{bridge?'正在读取连接状态':'请从托盘打开 MullvadSpeed'}</span></div>
  const go=key=>{if(v.city)send('city',{key:''});tabTo(key)}
  const page=v.city&&tab==='home'?'city':tab
  const Page={city:City,home:Home,ranking:Rankings,logs:Logs,settings:Settings}[page]
  // Commit the new page immediately. A leaving surface can never accept a second click.
  return <Palette.Provider value={dark}><MotionConfig reducedMotion="user">
    <Header v={v} tab={tab} go={go} reduced={reduced}/>
    <main><div key={page} data-page={page} className="page">
      <Page v={v} parameterEdits={parameterEdits} camera={camera} send={send} go={go} rates={rates} reduced={reduced}/>
    </div></main>
    <AnimatePresence>{toast&&<motion.div key={toast} className="toast glass" role="status"
      initial={reduced?false:{opacity:0,y:12,scale:.95}} animate={{opacity:1,y:0,scale:1}}
      exit={{opacity:0,y:reduced?0:6}} transition={reduced?{duration:0}:spring}>{toast}</motion.div>}</AnimatePresence>
  </MotionConfig></Palette.Provider>
}
class Fallback extends React.Component {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidCatch(){send('failed')}
  render(){return this.state.failed?null:this.props.children}
}
const mount=document.getElementById('root')
createRoot(mount).render(<Fallback><App/></Fallback>)
