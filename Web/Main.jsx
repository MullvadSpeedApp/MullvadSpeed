import React, {useState, useEffect, useRef} from 'react'
import {createRoot} from 'react-dom/client'
import {AnimatePresence, motion, MotionConfig, useReducedMotion} from 'motion/react'
import {MetalFx} from 'metal-fx'
import {BorderBeam} from 'border-beam'
import {SlidingNumber} from './vendor/sliding-number'
import {ArrowDown, ArrowUp, ArrowRight, ArrowLeft, Trophy, Globe2, Clock3, Settings2,
  Activity, ShieldCheck, ShieldAlert, ChevronRight, ChevronDown, Search, X, Pin, PinOff,
  Database, Gauge, History, CalendarClock, Check, Radio, LoaderCircle, Square, Waves} from 'lucide-react'
import logo from './logo.svg'
import './main.css'
import Earth from './Earth'
import {Settings, Logs, Rankings} from './Tools'

const bridge = window.chrome?.webview
const send = (type, extra={}) => bridge?.postMessage(JSON.stringify({type, ...extra}))
const modes = ['安全监控','手动优选','全自动优选']
const states = {connected:'已连接', connecting:'正在连接', disconnecting:'正在断开', disconnected:'未连接',error:'连接异常',unknown:'等待检测'}
const tabs = [['home','概览',Globe2],['ranking','排行',Trophy],['logs','日志',History],['settings','设置',Settings2]]
const spring = {type:'spring',stiffness:350,damping:31,mass:.86}
const ms = (x) => x == null ? '—' : x.toFixed(1)
const fmt = date => date ? new Date(date).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '暂无记录'
const dataSize = n => n >= 1073741824 ? (n/1073741824).toFixed(2)+' GiB' : (n/1048576).toFixed(1)+' MiB'
function Header({v,tab,go}) {
  return <header>
    <div className="brand"><img src={logo} alt=""/><b>MullvadSpeed</b></div>
    <nav className="glass" aria-label="主导航">
      {tabs.map(([key,label,Icon])=><button key={key} aria-label={label} title={label} data-nav={key} aria-current={tab===key?'page':undefined} onClick={()=>go(key)}>
        {tab===key&&<motion.span className="navPane" layoutId="tab" transition={spring}/>}
        <Icon size={17}/><span>{label}</span></button>)}
    </nav>
    <button className="mode" onClick={()=>go('settings')} title="工作模式"><i className={'dot m'+v.settings.mode}/>{v.settings.mode&&!v.settings.approval?'等待授权':modes[v.settings.mode]}<ChevronDown size={14}/></button>
  </header>
}

function Chart({values,id,detail=false}) {
  const max=Math.max(.001,...values), w=detail?360:154, h=detail?84:30
  const step=w/Math.max(1,values.length-1)
  const points=values.map((n,i)=>[values.length===1?w/2:i*step,h-2-(h-6)*n/max])
  const path=points.map(([x,y],i)=>{
    if (!i) return 'M'+x+','+y
    const [a,b]=points[i-1], mid=(x+a)/2
    return 'C'+mid+','+b+' '+mid+','+y+' '+x+','+y
  }).join(' ')
  if(!points.length) return null
  if(!detail&&values.length<2) return <div className="trace collecting" title="正在收集速率样本"/>
  return <svg className="trace" preserveAspectRatio="none" viewBox={'0 0 '+w+' '+h} aria-hidden="true">
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor="currentColor" stopOpacity=".22"/><stop stopColor="currentColor" offset="1" stopOpacity="0"/></linearGradient></defs>
    {points.length>1&&<path d={path+' L '+w+','+h+' L0,'+h+' Z'} fill={'url(#'+id+')'}/>}
    <motion.path d={path} stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round" initial={{pathLength:0}} animate={{pathLength:1}} transition={{duration:.7}}/>
    {(detail?points:points.slice(-1)).map(([x,y],i)=><circle key={i} cx={x} cy={y} r={detail?3:2.6} fill="currentColor"/>)}
  </svg>
}

function Rate({up,values,reduced}) {
  const n=values.at(-1)??0, Icon=up?ArrowUp:ArrowDown
  return <div className={up?'rate up':'rate'}>
    <div className="rateLabel"><Icon size={16} strokeWidth={2.5}/>{up?'上传':'下载'}<span>Mbps</span></div>
    <div className={n>=1000?"digits wide":"digits"} aria-label={ms(n)+' Mbps'}>{reduced?ms(n):<SlidingNumber value={Number(n.toFixed(1))}/>}</div>
    <Chart values={values} id={up?'u':'d'}/>
  </div>
}

function Action({icon:Icon,children,busy=false,disabled=false,onClick,reduced}) {
  const [hover,setHover]=useState(false)
  const child=<motion.button className={'primary'+(busy?' stop':'')} whileHover={{scale:1.025}} whileTap={{scale:.958}} transition={spring}
    disabled={disabled} onClick={onClick} onPointerEnter={()=>setHover(true)} onPointerLeave={()=>setHover(false)}><Icon size={19}/>{children}</motion.button>
  if (disabled||reduced) return child
  if (busy) return <BorderBeam theme="light" colorVariant="ocean" borderRadius={32} duration={1.75}>{child}</BorderBeam>
  return <MetalFx normalizeHostStyles={false} preset="chromatic" theme="light" strength={.85} paused={!hover} className="rim">{child}</MetalFx>
}

function SearchCities({cities,choose,close}) {
  const [query,set]=useState('')
  const rows=cities.filter(c=>[c.name,c.code,c.country,c.key].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <motion.div className="finder glass" initial={{opacity:0,y:9,scale:.96}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:12,scale:.97}} transition={spring} onKeyDown={e=>{if(e.key==='Escape')close()}}>
    <div><Search size={18}/><input autoFocus type="search" value={query} placeholder="国家、城市或代码" aria-label="搜索城市" onChange={e=>set(e.target.value)}/><button aria-label="关闭" onClick={close}><X size={18}/></button></div>
    <section>{rows.map(c=><button key={c.key} onClick={()=>choose(c)}><b>{c.name}</b><span>{c.country} · {c.code}</span><small>{c.count} 个节点</small></button>)}{!rows.length&&<p>未找到城市</p>}</section>
  </motion.div>
}
function Home({v,go,rates,reduced}) {
  const [finder,search]=useState(false)
  const active=v.cities.find(c=>c.key===v.active)
  const choose=c=>{search(false);send('city',{key:c.key})}
  const state=v.state?.toLowerCase(), connected=state==='connected'||state==='已连接'
  const label=states[state]||v.state||'等待检测', pin=v.settings.pinnedHostname
  const manual=v.settings.mode>0&&v.settings.approval
  const lock=v.busy||v.checking
  const isRecover=v.checking||(v.recoveryPending&&!v.busy)
  const modeHelp=pin?'查看已固定节点':!v.compatible?'查看兼容性':!manual?'选择优选模式':'一键测速并优选'
  const metrics=[[Clock3,'上次测速',fmt(v.lastRun)],[CalendarClock,'下次评估',v.nextRun?fmt(v.nextRun):v.settings.mode===2?'等待调度':'未开启自动优选'],[Database,'测速用量',dataSize(v.totalBytes)]]
  return <div data-home className={v.busy&&!v.checking?"home testing":"home"}>
    <section className="hero">
      <div className="summary">
        <div className={'connection'+(connected?' ok':'')}>{connected?<ShieldCheck size={19}/>:<ShieldAlert size={19}/>} {label}</div>
        <button className="location" data-city={active?.key} disabled={!active} onClick={()=>choose(active)}>
          <h1 className={(active?.name?.length||0)>5?'long':''}>{active?.name||(connected?v.node:'Mullvad VPN')}</h1>
          {active&&<ChevronRight className="goCity" strokeWidth={2}/>}
        </button>
        <div className="caption">{active&&<span>{active.country}</span>}<span>{v.node||'暂无节点'}</span>{pin&&<Pin size={15} aria-label={'固定 '+pin}/>}</div>
        <div className="rates">
          <Rate values={rates.map(r=>r[0])} reduced={reduced}/><Rate up values={rates.map(r=>r[1])} reduced={reduced}/>
        </div>
        <div className="actions">
          {isRecover?<><Action icon={ShieldCheck} reduced={reduced} disabled={lock} onClick={()=>send('verify')}>{v.checking?'正在核验':'只读核验恢复记录'}</Action>
            <button className="soft" disabled={lock||!v.compatible} onClick={()=>manual?send('restore'):go('settings')}>{manual?'尝试恢复':'模式设置'}</button></>:
          v.busy?<Action icon={Square} busy reduced={reduced} onClick={()=>send('cancel')}>停止任务</Action>:
          <Action icon={Gauge} reduced={reduced} onClick={()=>manual&&!pin&&v.compatible?send('global'):go('settings')}>{modeHelp}</Action>}
        </div>
        <button className="statusNote" title={v.message+' · '+v.automationStatus} onClick={()=>go('logs')}>{lock?<LoaderCircle size={15} className="rotor"/>:<Activity size={15}/>}<span>{isRecover?'恢复记录待核验':v.busy?v.message:pin?'已固定 '+pin:v.automationStatus||v.message}</span></button>
      </div>
      <div className="planet">
        {v.busy&&!v.checking&&!reduced&&<div className="sonar" aria-hidden><i/><i/><i/></div>}
        <Earth cities={v.cities} active={active} busy={v.busy&&!v.checking} onCity={choose} reduced={reduced}/>
        <button className="browse glass" onClick={()=>search(true)} aria-label="搜索城市"><Search size={16}/>{v.cities.length} 座城市</button>
        <AnimatePresence>{finder&&<SearchCities cities={v.cities} choose={choose} close={()=>search(false)}/>}</AnimatePresence>
      </div>
    </section>
    <footer className="glass overviewFoot">
      {metrics.map(([Icon,k,t],i)=><div key={k} title={i===2?'近 6 小时 '+dataSize(v.windowBytes)+' / '+v.settings.budgetMiB+' MiB':t}>
        <Icon size={21}/><div><span>{k}</span><strong>{t}</strong></div></div>)}
      <button className="events" onClick={()=>go('logs')} title={v.message}><Radio size={20}/><span>最新动态<strong>{v.message||'暂无记录'}</strong></span><ChevronRight size={16}/></button>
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
  const last=valid[point]||valid.at(-1), pinned=v.settings.pinnedHostname===row.host
  const canAct=!v.busy&&!v.recoveryPending&&!v.checking&&v.compatible
  return <motion.aside className="detail glass" initial={{opacity:0,x:10}} animate={{opacity:1,x:0}} transition={spring}>
    <div className="hostTitle"><div><strong>{row.host}</strong><p>{row.provider} · {row.owned?'自有服务器':'租用服务器'}</p></div>
      {v.extended&&<button className="pinBtn" title={pinned?'解除固定':'固定此节点'} aria-label={pinned?'解除固定':'固定此节点'} aria-pressed={pinned} disabled={!canAct} onClick={()=>send('pin',{host:pinned?'':row.host})}>{pinned?<PinOff size={18}/>:<Pin size={18}/>}</button>}</div>
    <div className="histTitle"><span>当前网络 · 下载历史</span>
      <div className="depth">{[false,true].map(d=><button key={String(d)} disabled={!current.some(r=>r.deep===d)} aria-pressed={deep===d} onClick={()=>{setPoint(null);setDepth(d)}}>{d?'深测':'快测'}</button>)}</div></div>
    {last?<><strong className="reading"><span>{ms(last.meanMbps)} <small>Mbps</small></span><small>{fmt(last.at)}</small></strong>
      <div className="histTrace" onMouseLeave={()=>setPoint(null)} onMouseMove={e=>{let b=e.currentTarget.getBoundingClientRect();setPoint(Math.round((e.clientX-b.left)/b.width*(valid.length-1)))}}>
        <Chart detail values={valid.map(d=>d.meanMbps)} id="history"/>
        {point!=null&&valid.length>1&&<i style={{left:point*100/(valid.length-1)+'%'}}/>}
      </div><div className="mini"><span>P10 <b>{ms(last.p10Mbps)}</b></span><span>上传 <b>{ms(last.uploadMbps)}</b></span>{v.extended&&<span>Ping <b>{ms(last.ping?.medianMs)} ms</b></span>}</div></>:
      <div className="noHist"><Waves size={30}/>当前网络暂无有效测速</div>}
    {hist.length>0&&<details><summary>全部记录 · {hist.length}</summary>
      {hist.map((r,i)=><p key={i} className="archive" title={r.valid?'下载 '+ms(r.meanMbps)+' · P10 '+ms(r.p10Mbps)+' · 上传 '+ms(r.uploadMbps)+' Mbps':'本次未取得有效样本'}><span>{fmt(r.at)} · {r.sameNetwork?'当前':'其他'} · {r.deep?'深测':'快测'}</span><b>{r.valid?ms(r.meanMbps):'失败'}</b></p>)}</details>}
    <div className="detailActions"><Action icon={v.node===row.host?Check:ArrowRight} reduced={reduced} disabled={!canAct||!!blockedByPin||v.node===row.host} onClick={()=>send('switch',{host:row.host})}>{v.node===row.host?'当前节点':'切换到此节点'}</Action>
    <p>{v.busy?'任务结束后可手动选择节点':blockedByPin?'请先到设置中解除固定':v.recoveryPending?'请先返回概览核验恢复记录':v.node===row.host?'正在使用此节点':'确认后才会切换，连接可能短暂中断'}</p></div>
  </motion.aside>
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
  const detail=useRef(null)
  return <div className="city" data-detail>
    <div className="cityTop">
      <button className="back glass" data-back onClick={()=>go('home')} aria-label="返回地球"><ArrowLeft size={21}/></button>
      <div><h2>{city?.name||'城市节点'}</h2><span>{city?.country} · {rows.length} 个节点</span></div>
      <div className="cityAction">
      {v.busy&&!v.checking?<Action reduced={reduced} busy icon={Square} onClick={()=>send('cancel')}>停止任务</Action>:
      <Action reduced={reduced} icon={Gauge} disabled={!rows.length||v.checking||v.recoveryPending||!v.compatible||!!v.settings.pinnedHostname} onClick={()=>send('probe')}>只测这个城市</Action>}</div>
    </div>
    {current&&<div className="progress" role="progressbar" aria-label="城市测速进度" aria-valuemax={round.total} aria-valuenow={done}><motion.span initial={{scaleX:0}} animate={{scaleX:done/Math.max(1,round.total)}} transition={spring}/></div>}
    <div className="cityMain">
      <div className="relayList glass">
        <div className="toolbar"><label><Search size={16}/><input type="search" placeholder="节点或供应商" value={filter} onChange={e=>setFilter(e.target.value)} aria-label="筛选节点"/></label>
        <span>{current?done+' / '+round.total:round?(weighted?'加权排名':'本轮下载'):'历史下载'} · Mbps</span></div>
        <section>{shown.map((r,i)=><motion.button layout={reduced?false:'position'} data-host={r.host} className="relay" key={r.host} transition={spring}
          onClick={()=>{select(r.host);if(innerWidth<785)detail.current?.scrollIntoView({behavior:reduced?'instant':'smooth',block:'start'})}} aria-pressed={r===row}>
          <span className="index">{rank(r)!=null?String(rows.indexOf(r)+1).padStart(2,'0'):'–'}</span>
          <div className="name"><b>{r.host} {r.host===v.node&&<i className="dot" title="当前节点"/>}{v.settings.pinnedHostname===r.host&&<Pin size={13}/>}</b><small>{r.provider}{!round&&r.latest&&!r.latest.sameNetwork?' · 其他网络':''}{r.ping?.medianMs!=null?' · '+ms(r.ping.medianMs)+' ms':''}</small></div>
          <div className="bar"><motion.i animate={{scaleX:(r.speed||0)/max}} initial={{scaleX:0}} transition={{...spring,delay:Math.min(i,8)*.025}}/></div>
          <div className="speed" title={round?r.result?.status:r.latest?fmt(r.latest.at)+(r.latest.deep?' · 深测':' · 快测')+(r.latest.sameNetwork?' · 当前网络':' · 其他网络'):'未测'}>{r.speed!=null?ms(r.speed):<small>{r.result?.status||(current?'待测':'未测')}</small>}{weighted&&<small>{ms(rank(r))} 分</small>}</div>
          <ChevronRight size={15}/>
        </motion.button>)}{!shown.length&&<p className="empty">没有匹配的节点</p>}</section>
      </div>
      <div className="sheet" ref={detail}>{row&&<HistoryPanel key={row.host} row={row} v={v} reduced={reduced}/>}</div>
    </div>
        <div className="note" role="status">
      {v.busy?v.message:v.recoveryPending?'请先返回概览核验恢复记录':v.settings.pinnedHostname?'已固定 '+v.settings.pinnedHostname+'，解除固定后可以测速':round?'本轮测速 · '+fmt(round.at):'测速将依次切换节点，结束后尝试恢复原连接。'}
      {!v.busy&&v.message&&<button title={v.message} onClick={()=>go('logs')}>{v.message}</button>}
    </div>
  </div>
}

function App() {
  const [v,view]=useState(null), [tab,tabTo]=useState('home'), [toast,say]=useState('')
  const [rates,setRates]=useState([]), reduced=useReducedMotion()
  useEffect(()=>{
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
    bridge.addEventListener('message',receive)
    send('ready')
    return ()=>{clearTimeout(timer);bridge.removeEventListener('message',receive)}
  },[])
  if(!v)return null
  const go=key=>{if(v.city)send('city',{key:''});tabTo(key)}
  const page=v.city&&tab==='home'?'city':tab
  const Page={city:City,home:Home,ranking:Rankings,logs:Logs,settings:Settings}[page]
  return <MotionConfig reducedMotion="user"><Header v={v} tab={tab} go={go}/>
    <main><AnimatePresence initial={false} mode="wait"><motion.div key={page} className="page"
      initial={{opacity:0,y:reduced?0:10,scale:reduced?1:.988}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,transition:{duration:.1}}}
      transition={spring}><Page v={v} send={send} go={go} rates={rates} reduced={reduced}/></motion.div></AnimatePresence></main>
    <AnimatePresence>{toast&&<motion.div className="toast glass" role="status" initial={{opacity:0,y:15}} animate={{opacity:1,y:0}} exit={{opacity:0,y:8}}>{toast}</motion.div>}</AnimatePresence>
  </MotionConfig>
}
class Fallback extends React.Component {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidCatch(){send('failed')}
  render(){return this.state.failed?null:this.props.children}
}
const mount=document.getElementById('root')
createRoot(mount).render(<Fallback><App/></Fallback>)
