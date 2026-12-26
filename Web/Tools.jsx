import { icons } from './layout.mjs'
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  Check, ChevronDown, Gauge, History, Info, Sun, Moon,
  ListFilter, MousePointer2, Pin, Radar, Search, ShieldCheck, SlidersHorizontal
} from 'lucide-react'
import { allocateWeights, defaultWeights, weightBounds } from './weights.mjs'
import PreferenceMenu from './PreferenceMenu.jsx'
import './tools.css'

const pageSpring = { type: 'spring', stiffness: 430, damping: 33, mass: .72 }
const switchSpring = { type: 'spring', stiffness: 520, damping: 31, mass: .72 }
const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const value = n => Number.isFinite(n) ? fmt.format(n) : '—'
const time = (at, full = false) => {
  const d = new Date(at)
  if (!at || !Number.isFinite(d.getTime())) return '—'
  const pad = n => String(n).padStart(2, '0')
  return (full ? d.getFullYear() + '/' : '') + pad(d.getMonth()+1) + '/' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + (full ? ':' + pad(d.getSeconds()) : '')
}

function ToolPage({ title, sub, actions, children, preferences = false }) {
  const reduce = useReducedMotion()
  return <div className="ms-tools">
    <motion.div className={preferences?'mst-content mst-prefs':'mst-content'} initial={reduce ? false : { opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }} transition={pageSpring}>
      <div className="mst-heading">
        <div><h1>{title}</h1>{sub && <p role="status">{sub}</p>}</div>
        {actions}
      </div>
      {children}
    </motion.div>
  </div>
}

function Picker({ id, label, selected, onChange, options }) {
  return <label className="mst-picker">
    <select id={id} aria-label={label} value={selected} onChange={e => onChange(e.target.value)}>
      {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
    <ChevronDown size={icons.small} aria-hidden />
  </label>
}

function Empty({ icon: Icon, title, children }) {
  return <div className="mst-empty">
    <span><Icon size={icons.panel} strokeWidth={1.65} /></span>
    <strong>{title}</strong><p>{children}</p>
  </div>
}

const modes = [
  [ShieldCheck, '安全监控', '仅查看连接和速率'],
  [MousePointer2, '手动优选', '手动确认测速和切换'],
  [Radar, '全自动优选', '空闲时按计划测速和切换']
]
const plan = [
  ['intervalHours', '定期评估间隔', '小时', 1, 48],
  ['cooldownMinutes', '切换冷却时间', '分钟', 15, 720],
  ['improvementPercent', '切换所需的最低提升', '%', 5, 200],
  ['budgetMiB', '每 6 小时测速流量上限', 'MiB', 128, 8192],
  ['maxCandidates', '全球测速候选数上限', '个', 2, 10]
]
const weights = [
  ['downloadWeight', '下载速度', '%', 0, 100, 'var(--t-down)'],
  ['stabilityWeight', '持续稳定性', '%', 0, 100, 'var(--t-steady)'],
  ['uploadWeight', '上传速度', '%', 0, 100, 'var(--t-upload)'],
  ['pingWeight', 'Ping 延迟', '%', 0, 100, 'var(--t-ping)']
]
const basicWeights = weights.slice(0,3).map(([key,title,unit,min,max,color],i) =>
  [key,title,unit,i===0?1:min,max,color])
const presets = [
  ['下载优先', defaultWeights], ['只看下载', [100, 0, 0, 0]],
  ['日常均衡', [50, 35, 15, 0]], ['稳定优先', [35, 60, 5, 0]],
  ['上传优先', [30, 20, 50, 0]], ['双向传输', [40, 20, 40, 0]]
]
const extendedPresets = [
  ...presets, ['最低 Ping', [0, 0, 0, 100]], ['综合均衡', [55, 20, 5, 20]]
]

const themes = [['system', '跟随系统'], ['light', '浅色'], ['dark', '深色'], ['schedule', '按时间切换']]

function ThemeTimes({v,send}) {
  const light=useRef(), dark=useRef()
  const [error,warn]=useState('')
  const description=useId()
  // Keep native time editing intact during regular status updates. A changed
  // host value (or a failed write) must also update an already edited input.
  useLayoutEffect(()=>{
    if(light.current.value!==v.lightAt)light.current.value=v.lightAt
    if(dark.current.value!==v.darkAt)dark.current.value=v.darkAt
    warn('')
  },[v.lightAt,v.darkAt,v.appearanceFailures])
  function sync() {
    const lightAt=light.current.value, darkAt=dark.current.value
    const invalid=!lightAt||!darkAt?'请输入完整时间':lightAt===darkAt?'两个时间不能相同':''
    warn(invalid)
    if(!invalid&&(lightAt!==v.lightAt||darkAt!==v.darkAt))send('appearance',{value:'schedule',lightAt,darkAt})
  }
  function reset(){
    light.current.value=v.lightAt;dark.current.value=v.darkAt
    warn('')
  }
  function time(ref,Icon,name,value){
    return <label><Icon size={icons.small}/><span>{name}开始时间</span>
      <input type="time" aria-label={name+'开始时间'} ref={ref} required defaultValue={value}
        aria-invalid={!!error} aria-describedby={description} onChange={sync} onKeyDown={e=>{if(e.key==='Escape')reset()}}/>
    </label>
  }
  return <div className="mst-clocks mst-group">
    {time(light,Sun,'浅色',v.lightAt)}
    {time(dark,Moon,'深色',v.darkAt)}
    <small id={description} role="status" className="mst-bad">
      {error&&<>{error}<button type="button" onClick={reset}>还原</button></>}
    </small>
  </div>
}

// Always validate the complete numeric set, including hidden fields. A null
// candidate supersedes an earlier edit without writing a partial configuration.
function validateParameters(raw, inputs, limits) {
  const numbers = Object.fromEntries(inputs.map(([key]) => [key, Number(raw[key])]))
  const total = limits.reduce((n,[key]) => n + numbers[key], 0)
  const invalid = inputs.find(([key,,,lo,hi]) =>
    !/^\d+$/.test(raw[key]) || numbers[key]<lo || numbers[key]>hi)
  let error = ''
  if (invalid) {
    const [key,label,,lo,hi] = invalid
    error = raw[key]==='' ? '请填写'+label : label+'需填 '+lo+'–'+hi+' 之间的整数'
  } else if (total!==100) error = '权重合计应为 100%，当前为 '+value(total)+'%'
  else if (!numbers.downloadWeight && !numbers.pingWeight) error = '下载或 Ping 权重至少一项大于 0'
  return {numbers, total, invalid, error}
}

// Sweep clockwise from twelve o'clock. A full circle needs its own SVG
// primitive because a single arc with coincident endpoints draws nothing.
function WeightPie({ limits, shares, active, highlight, controls }) {
  const gleam = useId()
  const label = limits.map(([,name],i)=>name+' '+shares[i]+'%').join('，')
  const point = percent => {
    const angle = (percent%100)*Math.PI/50
    return (50+49*Math.sin(angle))+' '+(50-49*Math.cos(angle))
  }
  let end = 0
  return <svg className="mst-pie" viewBox="0 0 100 100" role="img" aria-label={'评分权重，'+label}
      data-fine={shares.some(n=>n>0 && n<3)} onPointerLeave={()=>highlight(null)}>
    <defs>
      <linearGradient id={gleam} x1="0" y1="0" x2=".62" y2="1">
        <stop stopColor="#fff" stopOpacity=".14"/>
        <stop offset=".5" stopColor="#fff" stopOpacity="0"/>
        <stop offset="1" stopColor="#101316" stopOpacity=".06"/>
      </linearGradient>
    </defs>
    {limits.map(([key,,,,,color],i)=>{
      const share = shares[i]
      if (!share) return null
      const start = end
      end += share
      const path = 'M50 50 L'+point(start)+' A49 49 0 '+(share>50?1:0)+' 1 '+point(end)+' Z'
      return <g key={key} fill={color} data-weight={key}
          data-emphasis={active===i} opacity={shares[active] && active!==i ? 0.56 : 1}
          onPointerEnter={()=>highlight(i)}
          onClick={()=>controls.current[i]?.focus()}>
        {share===100 ? <circle cx="50" cy="50" r="49"/> : <path d={path}/>}
      </g>
    })}
    <ellipse cx="50" cy="50" rx="48.6" ry="48.6" fill={'url(#'+gleam+')'} pointerEvents="none"/>
  </svg>
}

export function Settings({ v, send, parameterEdits }) {
  const [edits, setEdits] = useState(()=>parameterEdits.current)
  const [checked, setChecked] = useState(null)
  const [custom, setCustom] = useState(false)
  const [expanded, expand] = useState(false)
  const [about, showAbout] = useState(false)
  const [jump, setJump] = useState('')
  const weighting = useRef(null)
  const sliders = useRef([])
  const [highlight, setHighlight] = useState(null)
  const advancedPanel = useRef(null)
  const aboutPanel = useRef(null)
  const advancedId = useId(), aboutId = useId()
  const modeId = useId()
  const reduce = useReducedMotion()
  const formStatus = useId()
  const prefs = v.settings
  const limits = v.extended ? weights : basicWeights
  const inputs = [...plan, ...limits]
  const raw = edits || Object.fromEntries(inputs.map(([key]) => [key,String(v.parameterDraft?.[key] ?? prefs[key])]))
  const {numbers,total,invalid,error} = validateParameters(raw, inputs, limits)
  const showError = error && (!edits || checked===edits)
  const failure = !error && v.parameterFailure
  const issueKey = invalid?.[0] || 'weights'
  // Preserve the raw edit across navigation and live speed updates. Only
  // release it after a matching persisted value, never on a stale snapshot.
  useEffect(() => {
    if (edits && !error && !v.parameterDraft && !v.parameterFailure &&
        inputs.every(([key])=>numbers[key]===prefs[key])) {
      parameterEdits.current=null
      setEdits(null)
    }
  }, [edits,prefs,v.parameterDraft,v.parameterFailure])
  useEffect(() => {
    if(!error || !edits) return
    const id=setTimeout(()=>setChecked(edits),650)
    return ()=>clearTimeout(id)
  },[edits,error])
  function edit(patch) {
    const next = { ...raw,...patch }
    const parsed = validateParameters(next,inputs,limits)
    parameterEdits.current=next
    setEdits(next)
    setChecked(null)
    send('parameters', {settings:parsed.error?null:parsed.numbers})
  }
  function revert() {
    const fields = invalid ? [invalid] : limits
    edit(Object.fromEntries(fields.map(([key])=>[key,String(prefs[key])])))
    setCustom(false)
  }
  function issue() {
    return <div className="mst-issue" role="alert">
      <span id={formStatus}>{failure || error}</span>
      {failure ? <button type="button" onClick={()=>send('retryParameters')}>重试</button> : <>
        {!expanded&&<button type="button" onClick={()=>showFields('error')}>定位</button>}
        <button type="button" onClick={revert}>还原</button>
      </>}
    </div>
  }
  const choices = v.extended ? extendedPresets : presets
  const preset = custom ? -1 : choices.findIndex(([,list]) => limits.every(([key],i) => numbers[key] === list[i]))
  // An explicit jump can reveal hidden fields. A status refresh never moves focus.
  useLayoutEffect(() => {
    if (!expanded) return
    const panel = advancedPanel.current
    if (!jump) return
    if (jump==='open') {
      panel.querySelector('section')?.scrollIntoView({block:'nearest'})
      setJump('')
      return
    }
    const target = (jump==='error' && panel.querySelector('input[aria-invalid="true"]')) ||
      panel.querySelector('.mst-weights input')
    target?.focus({ preventScroll:true })
    target?.closest('section')?.scrollIntoView({block:'start'})
    setJump('')
  }, [expanded, jump])
  useLayoutEffect(() => {
    if(about) aboutPanel.current?.scrollIntoView({block:'nearest'})
  }, [about])
  function showFields(section) {
    expand(true)
    setJump(section)
  }
  function changePreset(id) {
    weighting.current = null
    setCustom(id === '-1')
    if (id === '-1') { showFields('weights'); return }
    if (!choices[id]) return
    const values = Object.fromEntries(limits.map(([key],i) => [key, String(choices[id][1][i])]))
    edit(values)
  }
  const shares = limits.map(([key])=>numbers[key])
  function adjust(index, requested) {
    const previous = weighting.current
    // A preset, a different handle, or an external update establishes a new ratio.
    const continuing = previous?.index===index && previous.last.length===shares.length &&
      previous.last.every((n,i)=>n===shares[i])
    const start = continuing ? previous.start : shares
    setCustom(false)
    const next = allocateWeights(start,index,requested)
    weighting.current = { index, start, last:next }
    edit(Object.fromEntries(limits.map(([key],i)=>[key,String(next[i])])))
  }
  function slider([key,title,,,,color],index) {
    const [min,max] = weightBounds(shares,index)
    const current = shares[index]
    return <label key={key} className="mst-weight" data-lit={highlight===index}
        onPointerEnter={()=>setHighlight(index)} onPointerLeave={()=>setHighlight(null)}
        style={{'--weight-color':color,
        '--fill':(current-min)*100/(max-min)+'%'}}>
      <span>{title}</span>
      <input type="range" ref={el=>{sliders.current[index]=el}} min={min} max={max} step="1" value={current}
        aria-label={title} aria-valuetext={current+'%'}
        onChange={e=>adjust(index,e.currentTarget.valueAsNumber)}/>
      <span aria-hidden="true">{current}%</span>
    </label>
  }
  function field([key, title, unit, lo, hi]) {
    const bad=!!showError && key===issueKey
    return <React.Fragment key={key}>
      <label className="mst-field">
        <span>{title}<span className="mst-range" aria-hidden>{lo}–{hi}</span></span>
        <span className="mst-number">
          <input type="number" min={lo} max={hi} step="1" required value={raw[key]} aria-label={title}
            aria-invalid={bad} aria-describedby={bad?formStatus:undefined} inputMode="numeric"
            onChange={e=>edit({[key]:e.target.value})} onBlur={e=>{if(!e.relatedTarget)setChecked(edits)}}
            onKeyDown={e=>{
              if(e.key==='Enter')setChecked(edits)
              if(e.key==='Escape' && error)revert()
            }}/>
          <span>{unit}</span>
        </span>
      </label>
      {expanded && showError && key===issueKey && issue()}
    </React.Fragment>
  }
  const appearance=v.appearance||'system'
  const armed = !prefs.mode || prefs.approval
  const version = (v.version || '').replace(/^Mullvad(?: VPN)?\s*/i, '') || '未知'
  const blocked = !v.compatible || !armed || v.recoveryPending
  const attention = v.recoveryPending ? '请先在概览核验恢复记录。'
    : !v.compatible ? v.automationStatus || v.message || '暂时无法与 Mullvad VPN 通信。'
    : !armed ? '尚未授权。再次选择当前模式可查看授权提示。'
    : prefs.mode === 2 ? '空闲时会自动测速和切换节点，连接可能短暂中断。' : ''
  const hasPin = v.extended && prefs.pinnedHostname
  return <ToolPage title="设置" preferences>
    <section aria-label="工作模式" className="mst-modes">
      <h2>工作模式</h2>
      <div className="mst-mode" role="group" aria-label="工作模式">
        {modes.map(([Icon, label, detail], i) => <button key={i} type="button" aria-pressed={i === prefs.mode}
          aria-description={detail} title={detail}
          disabled={i !== 0 && !(i === 1 && prefs.mode === 2) && (v.busy || !v.compatible)}
          onClick={() => { if (i !== prefs.mode || (i && !prefs.approval)) send('mode', { mode: i }) }}>
          {i === prefs.mode && <motion.i aria-hidden className="mst-choice" layoutId={reduce ? undefined : modeId}
            transition={switchSpring} />}
          <Icon size={icons.action} strokeWidth={1.7} aria-hidden />
          <strong>{label}</strong>
          {i === prefs.mode && <Check className="mst-check" size={icons.small} strokeWidth={2.4} aria-hidden />}
        </button>)}
      </div>
      {attention && <p className={blocked?'mst-attention mst-bad':'mst-attention'} role="status">{attention}</p>}
    </section>

    <div className="mst-everyday">
      <PreferenceMenu id="strategy" label="优选策略" selected={preset} download={numbers.downloadWeight}
        extended={v.extended} onChange={changePreset}
        options={[...choices.map(([name,list],i)=>[String(i),name,list]),['-1','自定义权重']]} />
      <PreferenceMenu id="appearance" label="外观" selected={appearance} options={themes}
        onChange={value=>send('appearance',{value})} />
      {hasPin && <div className="mst-group mst-item mst-pin">
        <span><Pin size={icons.action} aria-hidden/>固定节点</span>
        <b>{prefs.pinnedHostname}</b>
        <button type="button" disabled={v.busy||v.recoveryPending} onClick={()=>send('pin',{host:''})}>解除固定</button>
      </div>}
      {appearance==='schedule'&&<ThemeTimes v={v} send={send}/>}
    </div>

    <div className="mst-options">
      <div className="mst-group">
        <button type="button" className="mst-open" aria-expanded={expanded} aria-controls={advancedId}
          onClick={()=>expanded?expand(false):showFields('open')}>
          <SlidersHorizontal size={icons.action} aria-hidden/>高级设置<ChevronDown size={icons.action} aria-hidden/>
        </button>
        <div className="mst-advanced" ref={advancedPanel} id={advancedId} hidden={!expanded}>
          <section>
            <h2>自动切换</h2>
            {plan.slice(0,3).map(field)}
          </section>
          <section>
            <h2>测速限制</h2>
            {plan.slice(3).map(field)}
          </section>
          <section className="mst-weights">
            <h2>评分权重</h2>
            {total===100 && shares.every(n=>Number.isInteger(n) && n>=0) &&
              <WeightPie limits={limits} shares={shares} controls={sliders}
                active={highlight} highlight={setHighlight}/>}
            <div className="mst-tracks">{limits.map(slider)}</div>
            {expanded && showError && issueKey==='weights' && issue()}
            {v.extended && numbers.pingWeight>0 && <p className="mst-hint">通过已核验的隧道测量到 1.1.1.1 的延迟。未测得延迟的节点不参与优选。</p>}
          </section>
        </div>
        {!expanded && showError && issue()}
        <motion.button type="button" layout={reduce?false:'position'}
          transition={{layout:pageSpring}}
          className="mst-open" aria-expanded={about} aria-controls={aboutId}
          onClick={()=>showAbout(!about)}>
          <Info size={icons.status} aria-hidden/>关于<ChevronDown size={icons.action} aria-hidden/>
        </motion.button>
        <dl ref={aboutPanel} id={aboutId} hidden={!about} className="mst-about">
          {v.helperVersion&&<div><dt>MullvadSpeed</dt><dd>{v.helperVersion}</dd></div>}
          <div><dt>Mullvad VPN</dt><dd>{version}</dd></div>
        </dl>
      </div>
      {failure && issue()}
    </div>
  </ToolPage>
}

// Literal matching keeps punctuation in node names and error details intact.
function marked(text, query) {
  if (!query) return text
  const lower = text.toLowerCase()
  const parts = []
  let start = 0
  for (let i = lower.indexOf(query); i >= 0; i = lower.indexOf(query, start)) {
    parts.push(text.slice(start, i), <mark key={i}>{text.slice(i, i + query.length)}</mark>)
    start = i + query.length
  }
  return parts.length ? [...parts, text.slice(start)] : text
}

export function Logs({ v }) {
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const logs = v.logs ?? []
  const kinds = new Set(logs.map(l => l.kind))
  if (filter) kinds.add(filter)
  const key = query.trim().toLowerCase()
  const groups = new Map()
  let count = 0
  for (const log of logs) {
    if (filter && log.kind !== filter) continue
    const stamp = time(log.at, true)
    if (key && !(log.kind + ' ' + log.message + ' ' + stamp).toLowerCase().includes(key)) continue
    const day = stamp.slice(0,10)
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day).push({ ...log, stamp })
    count++
  }
  return <ToolPage title="日志" sub={key || filter ? '匹配 '+count+' / '+logs.length+' 条' : '本机记录 · '+logs.length+' 条'}
    actions={<div className="mst-filter">
      <label className="mst-search"><Search size={icons.small} />
        <input type="search" aria-label="搜索日志" placeholder="搜索内容、类型或时间" value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <Picker label="日志类型" selected={filter} options={[['','全部类型'], ...Array.from(kinds,k => [k,k])]} onChange={setFilter} />
    </div>}>
    <div className="mst-log" data-filtered={!!(filter || key)}>
      {count ? Array.from(groups, ([day, events]) => <section key={day}>
        <h2>{marked(day,key)}</h2>
        {events.map((item,i) => <div className="mst-event" key={item.at+'-'+(events.length-i)}>
          <time dateTime={item.at} title={item.stamp}>{marked(item.stamp.slice(11) || '—',key)}</time>
          <span className="mst-kind" data-kind={item.kind}>{marked(item.kind,key)}</span>
          <span>{marked(item.message,key)}</span>
        </div>)}
      </section>) : logs.length ? <Empty title="没有匹配的日志" icon={ListFilter}>
        <button onClick={() => { setFilter(''); setQuery('') }}>清除筛选</button>
      </Empty> : <Empty title="暂无日志" icon={History}>切换、恢复和异常提醒会记录在这里。</Empty>}
    </div>
  </ToolPage>
}

function Timeline({ data }) {
  const [over, setOver] = useState(null)
  const reduce = useReducedMotion()
  const uid = useId().replace(/:/g,'')
  const last = data.length - 1
  const start = Date.parse(data[0].at), duration = Date.parse(data[last].at) - start
  const active = Math.min(last, over ?? last)
  const current = data[active]
  const peak = Math.max(1,...data.map(p => Math.max(p.downMbps,p.p10Mbps)))
  const step = 10 ** Math.floor(Math.log10(peak)) / 2
  const max = Math.ceil(peak * 1.06 / step) * step
  const x = p => duration ? (Date.parse(p.at) - start)/duration : .5
  const y = rate => 1 - rate/max
  const line = field => data.map((p,i) => (i ? 'L' : 'M') + x(p)*1000 + ',' + y(p[field])*180).join(' ')
  function move(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    const at = (e.clientX - rect.left)/rect.width
    setOver(data.reduce((near,p,i) => Math.abs(x(p)-at) < Math.abs(x(data[near])-at) ? i : near,0))
  }
  const point = { left: x(current)*100+'%' }
  return <div className="mst-history">
    <div className="mst-row">
      <div className="mst-legend">
        <span>平均下载 <b>{value(current.downMbps)}</b></span>
        <span title="下载速率的第 10 百分位数">P10 <b>{value(current.p10Mbps)}</b></span>
        Mbps
      </div>
      <time dateTime={current.at}>{time(current.at,true)} · {active+1} / {data.length}</time>
    </div>
    <div role="slider" aria-label="历史样本" aria-valuemin={1} aria-valuemax={data.length}
      aria-valuenow={active+1} aria-valuetext={time(current.at,true) + '，平均下载 ' + value(current.downMbps) + '，P10 ' + value(current.p10Mbps) + ' Mb/s'}
      tabIndex={0} className="mst-graph" data-scrubbing={over!=null} onPointerMove={move} onPointerDown={move}
      onPointerCancel={()=>setOver(null)}
      onPointerLeave={e => { if (e.pointerType === 'mouse') setOver(null) }} onBlur={() => setOver(null)}
      onKeyDown={e => {
        const to = { ArrowLeft: active-1, ArrowRight: active+1, ArrowUp: active+1, ArrowDown: active-1, Home: 0, End: last }[e.key]
        if (to != null) { e.preventDefault(); setOver(Math.max(0, Math.min(last,to))) }
      }}>
      {[max,max/2,0].map((rate,i) => <div aria-hidden className="mst-axis" key={i} style={{ top:i*50+'%' }}>
        <span>{value(rate)}</span>
      </div>)}
      <svg viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden>
        <defs>
          <linearGradient id={uid+'-wash'} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="var(--graph)" stopOpacity=".19"/>
            <stop offset=".56" stopColor="var(--graph)" stopOpacity=".055"/>
            <stop offset="1" stopColor="var(--graph)" stopOpacity="0"/>
          </linearGradient>
          <clipPath id={uid}>
            <motion.rect x="0" y="-3" height="186" initial={reduce || !duration ? false : { width:0 }}
              animate={{width:1000}} transition={{duration:reduce || over!=null ? 0 : .36, ease:[.2,.75,.2,1]}}/>
          </clipPath>
        </defs>
        <g clipPath={'url(#'+uid+')'}>
          {duration>0 && <path d={line('downMbps')+' L1000,180 L0,180 Z'} fill={'url(#'+uid+'-wash)'} />}
          {['downMbps','p10Mbps'].map((key,i) => <path key={key} d={line(key)} fill="none" strokeWidth={i ? 1.5 : 2}
            stroke={i ? 'var(--muted)' : 'var(--accent)'} strokeDasharray={i ? '4 4' : undefined}
            strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
        </g>
      </svg>
      <div className="mst-cursor" style={point} aria-hidden>
        <span style={{ top:y(current.downMbps)*100+'%' }} /><span style={{ top:y(current.p10Mbps)*100+'%' }} />
      </div>
    </div>
    <div className="mst-row mst-dates"><span>{time(data[0].at)}</span>{duration>0 && <span>{time(data[last].at)}</span>}</div>
  </div>
}

export function Rankings({ v }) {
  const [selected, setSelected] = useState('')
  const reduce = useReducedMotion()
  const marker = useId()
  const rows = v.rankings ?? []
  const history = v.history ?? []
  const fastest = rows.reduce((peak,row)=>Number.isFinite(row.downMbps) ? Math.max(peak,row.downMbps) : peak,0)
  const nodes = Array.from(new Set([...rows.map(r => r.node), ...history.map(h => h.node)])).sort()
  const node = nodes.includes(selected) ? selected : rows[0]?.node || nodes[0]
  const samples = history.filter(p => p.node === node && Number.isFinite(Date.parse(p.at)) &&
      Number.isFinite(p.downMbps) && p.downMbps>=0 && Number.isFinite(p.p10Mbps) && p.p10Mbps>=0)
    .sort((a,b) => Date.parse(a.at)-Date.parse(b.at)).slice(-90)
  return <ToolPage title="排行与历史" sub={rows.length ? (v.extended ? "当前网络 · 速率 Mbps · 延迟 ms" : "当前网络 · 速率 Mbps") : undefined}>
    <div className={'mst-panel mst-rank' + (v.extended ? ' mst-ping' : '')}>
      {rows.length ? <div className="mst-scroll" role="group" aria-label="节点排行">
        <div className="mst-rank-line mst-labels" aria-hidden>
          <span>节点</span><span>综合分 ↓</span><span>下载</span><span title="下载速率的第 10 百分位数">P10</span><span>上传</span>
          {v.extended && <span>Ping</span>}<span>测速时间</span>
        </div>
        {rows.map((r,i) => <button key={r.node} className="mst-rank-line" aria-pressed={node===r.node} onClick={() => setSelected(r.node)}>
          {node===r.node && <motion.i aria-hidden layoutId={reduce ? undefined : marker} transition={switchSpring} />}
          <span className="mst-host"><em>{String(i+1).padStart(2,'0')}</em><span>{r.node}<small>{r.provider}{r.node === v.node ? ' · 当前' : ''}</small></span></span>
          <span data-field="综合分">{r.score>0 ? value(r.score) : '—'}</span>
          <span data-field="下载">
            {fastest>0 && Number.isFinite(r.downMbps) && <span className="mst-rate-scale" aria-hidden>
              <i style={{ transform:'scaleX('+Math.max(0,r.downMbps/fastest)+')' }}/>
            </span>}
            {value(r.downMbps)}
          </span>
          <span data-field="P10" title="下载速率的第 10 百分位数">{value(r.p10Mbps)}</span>
          <span data-field="上传">{value(r.upMbps)}</span>
          {v.extended && <span data-field="Ping" title={r.ping?.sent ? 'ICMP 回应 ' + r.ping.received+'/'+r.ping.sent : '未测或路径不可用'}>{value(r.ping?.medianMs)}</span>}
          <time dateTime={r.at} title={time(r.at,true)}>{time(r.at)}</time>
        </button>)}
      </div> : <Empty icon={Gauge} title="当前网络暂无排名">完成有效测速后，这里会显示可比较的结果。</Empty>}
    </div>
    <section className="mst-panel mst-chart">
      <div className="mst-row">
        <h2>下载历史</h2>
        {node && <Picker label="历史节点" selected={node} options={nodes.map(n => [n,n])} onChange={setSelected} />}
      </div>
      {samples.length ? <Timeline data={samples} key={node} /> : <Empty title="暂无有效深测记录" icon={History}>有深测记录后会显示平均下载与 P10 曲线。</Empty>}
    </section>
  </ToolPage>
}
