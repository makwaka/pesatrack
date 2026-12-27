import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useApp } from '../lib/app'
import { Money } from './ui'
import { money } from '../lib/money'
import { day } from '../lib/labels'
import { format, parseISO } from 'date-fns'

type Series = { key: string; label: string; dash?: boolean }
type Point = Record<string, any>
const color = ['var(--c1)', 'var(--c2)']
const Legend = ({ series, square }: { series: Series[]; square?: boolean }) => series.length < 2 ? null : <ul className="mb-2 flex flex-wrap gap-x-5 text-sm text-muted">{series.map((s, i) => <li key={s.key} className="flex items-center gap-2"><svg width="18" height="10" aria-hidden>{square ? <rect width="10" height="10" x="4" rx="2" fill={color[i]} /> : <line x1="0" x2="18" y1="5" y2="5" stroke={color[i]} strokeWidth="2.5" strokeDasharray={s.dash ? '5 3' : undefined} />}</svg>{s.label}</li>)}</ul>
function Tip({ active, payload, label, series, cur, monthly }: any) {
  const { hidden } = useApp(); if (!active || !payload?.length) return null; const p = payload[0].payload
  return <div className="rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink shadow-lg"><p className="text-muted">{monthly ? label : day(p.date)}</p>{series.map((s: Series, i: number) => <p key={s.key} className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: color[i] }} />{s.label}<b className="ml-auto pl-3">{hidden ? '••••••' : money(p[s.key] ?? 0, cur)}</b></p>)}</div>
}
const axis = { tickLine: false, axisLine: false, tick: { fill: 'var(--muted)', fontSize: 12 } } as const
const tick = (hidden: boolean) => (v: number) => hidden ? '•••' : money(v, '', { compact: true }).replace(' ', '').replace('.00', '')
/** First series is a filled area, any second one a dashed line. Dates are placed to scale. */
export function TimeChart({ data, series, cur, height = 230, label }: { data: Point[]; series: Series[]; cur: string; height?: number; label: string }) {
  const { hidden } = useApp(), rows = data.map(d => ({ ...d, t: Date.parse(d.date), ...Object.fromEntries(series.map(s => [s.key, Number(d[s.key])])) }) as Point), span = rows.length ? rows.at(-1)!.t - rows[0].t : 0
  return <figure aria-label={label} className="min-w-0"><Legend series={series} /><ResponsiveContainer width="100%" height={height}><AreaChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
    <CartesianGrid vertical={false} stroke="var(--line)" /><XAxis {...axis} dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} minTickGap={48} tickFormatter={t => format(t, span > 300 * 864e5 ? 'MMM yy' : 'd MMM')} /><YAxis {...axis} width={52} domain={[0, 'auto']} tickFormatter={tick(hidden)} />
    <Tooltip cursor={{ stroke: 'var(--muted)' }} content={<Tip series={series} cur={cur} />} /><Area dataKey={series[0].key} type="linear" stroke={color[0]} strokeWidth={2} fill={color[0]} fillOpacity={0.12} isAnimationActive={false} activeDot={{ r: 4 }} />
    {series[1] && <Area dataKey={series[1].key} type="linear" stroke={color[1]} strokeWidth={2} strokeDasharray="5 3" fill="none" isAnimationActive={false} activeDot={{ r: 4 }} />}
  </AreaChart></ResponsiveContainer></figure>
}
export function MonthBars({ data, series, cur, height = 210, label, months = 12 }: { months?: number; data: { date: string; [k: string]: any }[]; series: Series[]; cur: string; height?: number; label: string }) {
  const { hidden } = useApp(), m = new Map<string, Point>()
  for (const d of data) { const k = d.date.slice(0, 7), r = m.get(k) ?? { k, name: format(parseISO(k + '-01'), 'MMM yy') }; series.forEach(s => { r[s.key] = (r[s.key] ?? 0) + Number(d[s.key]) }); m.set(k, r) }
  const keys = [...m.keys()].sort(), rows: Point[] = []
  if (keys.length) for (let [y, mo] = keys[0].split('-').map(Number); ;) { const k = `${y}-${String(mo).padStart(2, '0')}`; rows.push(m.get(k) ?? { k, name: format(parseISO(k + '-01'), 'MMM yy'), ...Object.fromEntries(series.map(s => [s.key, 0])) }); if (k >= keys.at(-1)!) break; if (++mo > 12) { mo = 1; y++ } }
  return <figure aria-label={label} className="min-w-0"><Legend series={series} square /><ResponsiveContainer width="100%" height={height}><BarChart data={rows.slice(-months)} barGap={2} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis {...axis} dataKey="name" minTickGap={12} /><YAxis {...axis} width={52} tickFormatter={tick(hidden)} /><Tooltip cursor={{ fill: 'var(--sunk)' }} content={<Tip series={series} cur={cur} monthly />} />{series.map((s, i) => <Bar key={s.key} dataKey={s.key} fill={color[i]} maxBarSize={22} radius={[4, 4, 0, 0]} isAnimationActive={false} />)}</BarChart></ResponsiveContainer></figure>
}
const slice = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)']
/** Up to four parts of a whole. Colours belong to the part (`c`), so hiding one never recolours the rest. The list beside it doubles as the table. */
export function Donut({ parts, cur, label }: { parts: { name: string; v: number; c: number }[]; cur: string; label: string }) {
  const { hidden } = useApp(), total = parts.reduce((a, p) => a + p.v, 0), share = (v: number) => `${((v / total) * 100).toFixed(1)}%`
  return <figure aria-label={label} className="flex flex-wrap items-center gap-x-6 gap-y-3"><div className="mx-auto size-44 shrink-0"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={parts} dataKey="v" nameKey="name" innerRadius="64%" outerRadius="100%" stroke="var(--panel)" strokeWidth={2} startAngle={90} endAngle={-270} isAnimationActive={false}>{parts.map(p => <Cell key={p.name} fill={slice[p.c]} />)}</Pie>
    <Tooltip content={({ active, payload }: any) => active && payload?.length ? <div className="rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink shadow-lg">{payload[0].payload.name}<b className="block">{hidden ? '••••••' : money(payload[0].payload.v, cur)}</b>{share(payload[0].payload.v)}</div> : null} /></PieChart></ResponsiveContainer></div>
    <ul className="min-w-48 flex-1 divide-y divide-line">{parts.map(p => <li key={p.name} className="flex items-center gap-2 py-2"><span aria-hidden className="size-3 shrink-0 rounded-sm" style={{ background: slice[p.c] }} /><span className="min-w-0 flex-1">{p.name}<span className="block text-sm text-muted">{share(p.v)}</span></span><b><Money v={p.v} cur={cur} compact /></b></li>)}</ul></figure>
}
export function BarList({ rows, cur, label }: { rows: { name: string; v: number }[]; cur: string; label: string }) {
  const top = Math.max(...rows.map(r => r.v)), total = rows.reduce((a, r) => a + r.v, 0)
  return <ul aria-label={label} className="space-y-3">{rows.map(r => <li key={r.name}><div className="mb-1 flex justify-between gap-3 text-sm"><span className="min-w-0 truncate">{r.name}</span><span className="shrink-0"><b><Money v={r.v} cur={cur} compact /></b> <span className="text-muted">{((r.v / total) * 100).toFixed(1)}%</span></span></div><div className="h-2.5 rounded-r-sm" style={{ width: `${Math.max(1, (r.v / top) * 100)}%`, background: 'var(--c1)' }} /></li>)}</ul>
}
/** Up to four lines on one scale. `x` is a number placed to scale. Amounts follow the privacy eye; an index or a percentage does not need to. */
export function LineSet({ data, series, label, x, money: isMoney = true, value, height = 260, goal }: { data: Point[]; series: { key: string; label: string; c: number; dash?: boolean }[]; label: string; x: (v: number) => string; money?: boolean; value?: (v: number) => string; height?: number; goal?: { v: number; label: string } }) {
  const { hidden, boot } = useApp(), cur = boot.profile.base_currency, show = (v: number) => isMoney ? hidden ? '••••••' : money(v, cur, { compact: true }) : value!(v)
  return <figure aria-label={label} className="min-w-0"><ul className="mb-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">{series.map(s => <li key={s.key} className="flex items-center gap-2"><svg width="18" height="10" aria-hidden><line x1="0" x2="18" y1="5" y2="5" stroke={slice[s.c]} strokeWidth="2.5" strokeDasharray={s.dash ? '5 3' : undefined} /></svg>{s.label}</li>)}</ul>
    <ResponsiveContainer width="100%" height={height}><LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}><CartesianGrid vertical={false} stroke="var(--line)" /><XAxis {...axis} dataKey="x" type="number" domain={['dataMin', 'dataMax']} minTickGap={40} tickFormatter={x} /><YAxis {...axis} width={52} domain={isMoney ? [0, 'auto'] : ['auto', 'auto']} tickFormatter={isMoney ? tick(hidden) : value} />
      {goal && <ReferenceLine y={goal.v} ifOverflow="extendDomain" stroke="var(--muted)" strokeDasharray="2 4" label={{ value: goal.label, position: 'insideTopLeft', fill: 'var(--muted)', fontSize: 12 }} />}
      <Tooltip cursor={{ stroke: 'var(--muted)' }} content={({ active, payload }: any) => active && payload?.length ? <div className="rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink shadow-lg"><p className="text-muted">{x(payload[0].payload.x)}</p>{series.map(s => payload[0].payload[s.key] === undefined ? null : <p key={s.key} className="flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: slice[s.c] }} />{s.label}<b className="ml-auto pl-3">{show(payload[0].payload[s.key])}</b></p>)}</div> : null} />
      {series.map(s => <Line key={s.key} dataKey={s.key} type="linear" stroke={slice[s.c]} strokeWidth={2} strokeDasharray={s.dash ? '5 3' : undefined} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} connectNulls />)}</LineChart></ResponsiveContainer></figure>
}
