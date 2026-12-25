import React, { useEffect, useId, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  Activity, Check, ChevronDown, Clock3, Gauge, History,
  ListFilter, MousePointer2, Pin, Radar, Search, ShieldCheck, SlidersHorizontal
} from 'lucide-react'
import './tools.css'

const pageSpring = { type: 'spring', stiffness: 360, damping: 32 }
const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const value = n => Number.isFinite(n) ? fmt.format(n) : '—'
const time = (at, full = false) => {
  const d = new Date(at)
  if (!at || !Number.isFinite(d.getTime())) return '—'
  const pad = n => String(n).padStart(2, '0')
  return (full ? d.getFullYear() + '/' : '') + pad(d.getMonth()+1) + '/' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + (full ? ':' + pad(d.getSeconds()) : '')
}

function ToolPage({ title, sub, actions, children }) {
  const reduce = useReducedMotion()
  return <div className="ms-tools">
    <motion.div className="mst-content" initial={reduce ? false : { opacity: 0, y: 9 }}
      animate={{ opacity: 1, y: 0 }} transition={pageSpring}>
      <div className="mst-heading">
        <div><h1>{title}</h1><p>{sub}</p></div>
        {actions}
      </div>
      {children}
    </motion.div>
  </div>
}

function Picker({ label, selected, onChange, options }) {
  return <label className="mst-picker">
    <select aria-label={label} value={selected} onChange={e => onChange(e.target.value)}>
      {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
    </select>
    <ChevronDown size={15} aria-hidden />
  </label>
}

function Empty({ icon: Icon, title, children }) {
  return <div className="mst-empty">
    <span><Icon size={26} strokeWidth={1.65} /></span>
    <strong>{title}</strong><p>{children}</p>
  </div>
}

const modes = [
  [ShieldCheck, '安全监控', '仅查看连接和速率'],
  [MousePointer2, '手动优选', '每次由你确认测速与切换'],
  [Radar, '全自动优选', '空闲时按计划测速与切换']
]
const plan = [
  ['intervalHours', '定期评估间隔', '小时', 1, 48],
  ['cooldownMinutes', '自动切换冷却', '分钟', 15, 720],
  ['improvementPercent', '最低切换提升', '%', 5, 200],
  ['budgetMiB', '每 6 小时流量预算', 'MiB', 128, 8192],
  ['maxCandidates', '全球候选上限', '个', 2, 10]
]
const weights = [
  ['downloadWeight', '下载速度', '%', 0, 100, '#087aff'],
  ['stabilityWeight', '持续稳定性', '%', 0, 100, '#30baa4'],
  ['uploadWeight', '上传速度', '%', 0, 100, '#9471e8'],
  ['pingWeight', 'Ping 延迟', '%', 0, 100, '#e89b49']
]
const presets = [
  ['下载优先', [75, 20, 5, 0]], ['只看下载', [100, 0, 0, 0]],
  ['最低 Ping', [0, 0, 0, 100]], ['综合均衡', [55, 20, 5, 20]]
]

// Only submit the editable numeric properties. Mode, approval and pin changes
// are owned by the host, independently of this partially edited form.
export function Settings({ v, send }) {
  const [edits, setEdits] = useState({})
  const [custom, setCustom] = useState(false)
  const prefs = v.settings
  const limits = v.extended ? weights : weights.slice(0, 3)
  const inputs = [...plan, ...limits]
  const text = key => edits[key] ?? String(prefs[key])
  const numbers = Object.fromEntries(inputs.map(([key]) => [key, Number(text(key))]))
  const dirty = inputs.some(([key]) => !text(key).length || numbers[key] !== prefs[key])
  const invalid = inputs.find(([key,,,lo,hi]) => !text(key).length || !Number.isInteger(numbers[key]) ||
    numbers[key] < lo || numbers[key] > hi)
  const total = limits.reduce((n,[key]) => n + numbers[key], 0)
  const error = invalid ? invalid[1] + '需填 ' + invalid[3] + '–' + invalid[4] + ' 的整数' :
    total !== 100 ? '权重合计需为 100%，当前为 ' + value(total) + '%' :
    !(numbers.downloadWeight + (numbers.pingWeight ?? 0)) ?
      (v.extended ? '下载或 Ping 权重至少一项大于 0' : '下载权重需大于 0') : ''
  // Drop only acknowledged edits. A periodic refresh must not erase a partial input.
  useEffect(() => {
    if (!dirty && Object.keys(edits).length) setEdits({})
  }, [dirty, edits])
  const preset = custom ? -1 : presets.findIndex(([,list]) => limits.every(([key],i) => numbers[key] === list[i]))
  function changePreset(id) {
    setCustom(id === '-1')
    if (!presets[id]) return
    const values = Object.fromEntries(limits.map(([key],i) => [key, String(presets[id][1][i])]))
    setEdits(prev => ({ ...prev, ...values }))
  }
  function field([key, title, unit, lo, hi, color]) {
    return <label key={key} className="mst-field">
      <span>{color && <i style={{ backgroundColor: color }} />}{title}</span>
      <span className="mst-number">
        <input type="number" min={lo} max={hi} step="1" required value={text(key)} aria-label={title}
          aria-invalid={invalid?.[0] === key} onChange={e => {
            const raw = e.target.value
            setEdits(prev => ({ ...prev, [key]: raw }))
          }} />
        <span>{unit}</span>
      </span>
    </label>
  }
  function save(e) {
    e.preventDefault()
    if (dirty && !error && !v.busy) send('save', { settings: numbers })
  }
  const modeLabel = modes[prefs.mode]?.[1] ?? '安全监控'
  const armed = !prefs.mode || prefs.approval
  return <ToolPage title="设置" sub={'Mullvad '+(v.version||'版本未知')+'　·　工作模式立即保存，计划和评分调整后需保存。'}>
    <div className="mst-panel glass">
      <div className="mst-row">
        <h2>工作模式</h2>
        <span className="mst-sub">{armed ? '下次启动 · ' + modeLabel : modeLabel + ' · 待授权'}</span>
      </div>
      <div className="mst-mode" role="group" aria-label="工作模式">
        {modes.map(([Icon, label, detail], i) => <button key={i} type="button" aria-pressed={i === prefs.mode}
          disabled={i !== 0 && !(i === 1 && prefs.mode === 2) && (v.busy || !v.compatible)}
          onClick={() => { if (i !== prefs.mode || (i && !prefs.approval)) send('mode', { mode: i }) }}>
          <Icon size={21} strokeWidth={1.8} />
          <span><strong>{label}</strong><small>{detail}</small></span>
          {i === prefs.mode && <Check size={16} strokeWidth={2.5} />}
        </button>)}
      </div>
      {(!v.compatible || !armed || v.recoveryPending) && <p className="mst-hint">{v.automationStatus || v.message}</p>}
      {v.extended && <div className="mst-pin">
        <Pin size={15} /><span>固定节点</span>
        <b>{prefs.pinnedHostname || '未固定'}</b>
        {prefs.pinnedHostname && <button type="button" disabled={v.busy||v.recoveryPending} onClick={() => send('pin', { host: '' })}>解除固定</button>}
      </div>}
    </div>
    <form onSubmit={save} noValidate>
      <div className="mst-split">
        <section className="mst-panel glass">
          <h2><Clock3 size={18} />计划与流量</h2>
          {plan.map(field)}
        </section>
        <section className="mst-panel glass">
          <div className="mst-row">
            <h2><SlidersHorizontal size={18} />评分权重</h2>
            <Picker label="优选策略" selected={preset} onChange={changePreset}
              options={[...(v.extended ? presets : presets.slice(0,2)).map(([name],i) => [i,name]),[-1,'自定义权重']]} />
          </div>
          <div className="mst-stack" aria-hidden>
            {limits.map(([key,,,,,color]) => <span key={key} style={{ backgroundColor: color,
              width: Math.max(0, numbers[key] || 0) / Math.max(total, 100) * 100 + '%' }} />)}
          </div>
          {limits.map(field)}
          {v.extended && <p className="mst-hint">Ping 权重大于 0 时经已核验的隧道测量至 1.1.1.1 的往返延迟。缺测节点不参与加权优选。</p>}
        </section>
      </div>
      <div className="mst-save glass">
        <span role="status" className={error ? 'mst-bad' : ''}>{error || (v.busy ? '任务结束后可保存' : dirty ? '修改尚未保存' : '与当前配置一致')}</span>
        {dirty && <button type="button" onClick={() => { setEdits({}); setCustom(false) }}>还原修改</button>}
        <button className="mst-primary" type="submit" disabled={!!error || !dirty || v.busy}>保存设置</button>
      </div>
    </form>
  </ToolPage>
}

export function Logs({ v }) {
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const logs = v.logs ?? []
  const kinds = Array.from(new Set(logs.map(l => l.kind)))
  const key = query.trim().toLowerCase()
  const shown = logs.filter(l => (!filter || l.kind === filter) &&
    (!key || (l.message + ' ' + time(l.at, true)).toLowerCase().includes(key)))
  const options = [['','全部类型'], ...Array.from(new Set([...kinds,...(filter ? [filter] : [])])).map(k => [k,k])]
  return <ToolPage title="日志" sub={'本机保留最近 ' + logs.length + ' 条记录'} actions={
    <div className="mst-filter">
      <label className="mst-search"><Search size={16} />
        <input type="search" aria-label="搜索日志" placeholder="搜索内容或时间" value={query} onChange={e => setQuery(e.target.value)} />
      </label>
      <Picker label="日志类型" selected={filter} options={options} onChange={setFilter} />
    </div>}>
    <div className="mst-panel glass mst-log">
      {shown.length ? shown.map((l,i) => <div className="mst-event" key={l.at + '-' + (shown.length-i)}>
        <time dateTime={l.at}>{time(l.at, true)}</time>
        <span className="mst-kind" data-kind={l.kind}>{l.kind}</span>
        <span>{l.message}</span>
      </div>) : logs.length ? <Empty title="没有匹配的日志" icon={ListFilter}>
        <button onClick={() => { setFilter(''); setQuery('') }}>清除筛选</button>
      </Empty> : <Empty title="暂无日志" icon={History}>切换、恢复和异常提醒会记录在这里。</Empty>}
    </div>
  </ToolPage>
}

function Timeline({ data }) {
  const [over, setOver] = useState(null)
  const uid = useId().replace(/:/g,'')
  const last = data.length - 1
  const start = Date.parse(data[0].at), duration = Date.parse(data[last].at) - start
  const active = Math.min(last, over ?? last)
  const current = data[active]
  const max = Math.max(1, ...data.map(p => Math.max(p.downMbps, p.p10Mbps))) * 1.1
  const x = p => duration ? (Date.parse(p.at) - start)/duration : .5
  const y = rate => 1 - rate/max
  const line = field => data.map((p,i) => (i ? 'L' : 'M') + x(p)*1000 + ',' + y(p[field])*180).join(' ')
  function move(e) {
    const rect = e.currentTarget.getBoundingClientRect()
    const at = (e.clientX - rect.left)/rect.width
    setOver(data.reduce((near,p,i) => Math.abs(x(p)-at) < Math.abs(x(data[near])-at) ? i : near,0))
  }
  return <div className="mst-history">
    <div className="mst-row">
      <time dateTime={current.at}>{time(current.at,true)}</time>
      <span className="mst-legend"><b>平均 {value(current.downMbps)}</b><b>P10 {value(current.p10Mbps)}</b>Mb/s</span>
    </div>
    <div role="slider" aria-label="历史样本" aria-valuemin={1} aria-valuemax={data.length}
      aria-valuenow={active+1} aria-valuetext={time(current.at,true) + '，平均下载 ' + value(current.downMbps) + '，P10 ' + value(current.p10Mbps)}
      tabIndex={0} className="mst-graph" onPointerMove={move} onPointerLeave={() => setOver(null)} onBlur={() => setOver(null)}
      onKeyDown={e => {
        const to = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: last }[e.key]
        if (to != null) { e.preventDefault(); setOver(Math.max(0, Math.min(last,to))) }
      }}>
      <svg viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden>
        <defs><linearGradient id={uid} x2="0%" y2="100%">
          <stop stopColor="#1185ff" stopOpacity=".23" /><stop offset="1" stopColor="#1185ff" stopOpacity=".015" />
        </linearGradient></defs>
        {duration>0 && <path d={line('downMbps')+' L1000,180 L0,180 Z'} fill={'url(#'+uid+')'} />}
        {['downMbps','p10Mbps'].map((key,i) => <path key={key} d={line(key)} fill="none" strokeWidth="2"
          stroke={i ? '#8257da' : '#0071e3'} strokeDasharray={i ? '5 4' : undefined} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />)}
      </svg>
      <div className="mst-cursor" style={{ left:x(current)*100+'%' }}>
        <span style={{ top:y(current.downMbps)*100+'%' }} /><span style={{ top:y(current.p10Mbps)*100+'%' }} />
      </div>
    </div>
    <div className="mst-row"><span>{time(data[0].at)}</span>{duration>0 && <span>{time(data[last].at)}</span>}</div>
  </div>
}

export function Rankings({ v }) {
  const [selected, setSelected] = useState('')
  const rows = v.rankings ?? []
  const history = v.history ?? []
  const nodes = Array.from(new Set([...rows.map(r => r.node), ...history.map(h => h.node)])).sort()
  const node = nodes.includes(selected) ? selected : rows[0]?.node || nodes[0]
  const samples = history.filter(p => p.node === node && Number.isFinite(Date.parse(p.at)) &&
      Number.isFinite(p.downMbps) && p.downMbps>=0 && Number.isFinite(p.p10Mbps) && p.p10Mbps>=0)
    .sort((a,b) => Date.parse(a.at)-Date.parse(b.at)).slice(-90)
  return <ToolPage title="排行与历史" sub="当前网络的有效结果，按综合分排序。选择节点可查看深测历史。">
    <div className={'mst-panel glass mst-rank' + (v.extended ? ' mst-ping' : '')}>
      {rows.length ? <div className="mst-scroll">
        <div className="mst-rank-line mst-labels" aria-hidden>
          <span>节点</span><span>综合分</span><span>下载</span><span>P10</span><span>上传</span>
          {v.extended && <span>Ping</span>}<span>测速时间</span>
        </div>
        {rows.map((r,i) => <button key={r.node} className="mst-rank-line" aria-pressed={node===r.node} onClick={() => setSelected(r.node)}>
          <span className="mst-host"><em>{i+1}</em><span>{r.node}<small>{r.provider}</small></span></span>
          <span data-field="综合分">{r.score>0 ? value(r.score) : '—'}</span>
          <span data-field="下载">{value(r.downMbps)}</span>
          <span data-field="P10">{value(r.p10Mbps)}</span>
          <span data-field="上传">{value(r.upMbps)}</span>
          {v.extended && <span data-field="Ping" title={r.ping?.sent ? 'ICMP 回应 ' + r.ping.received+'/'+r.ping.sent : '未测或路径不可用'}>{value(r.ping?.medianMs)}</span>}
          <time dateTime={r.at} title={time(r.at,true)}>{time(r.at)}</time>
        </button>)}
      </div> : <Empty icon={Gauge} title="当前网络暂无排名">完成有效测速后，这里会显示可比较的结果。</Empty>}
      {rows.length>0 && <p className="mst-hint">速率单位为 Mb/s。P10 表示下载速率的第 10 百分位数。{v.extended && 'Ping 单位为 ms。'}</p>}
    </div>
    <section className="mst-panel glass">
      <div className="mst-row">
        <h2><Activity size={19} />下载历史</h2>
        {node && <Picker label="历史节点" selected={node} options={nodes.map(n => [n,n])} onChange={setSelected} />}
      </div>
      {samples.length ? <Timeline data={samples} key={node} /> : <Empty title="暂无有效深测记录" icon={History}>有深测记录后会显示平均下载与 P10 曲线。</Empty>}
    </section>
  </ToolPage>
}
