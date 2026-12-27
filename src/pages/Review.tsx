import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { addDays, format, parseISO, subDays } from 'date-fns'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, FileSpreadsheet, FileText } from 'lucide-react'
import { useApp, useRead } from '../lib/app'
import type { Change, Dash, Debt, Goal, Loan, Overview } from '../lib/types'
import { review, reviewGroups, reviewReport, type Figure } from '../lib/insights'
import { goalPlan, iso, monthEnd, monthOf, shiftMonth } from '../lib/plan'
import { fileName, save, toPdf, toXlsx } from '../lib/export'
import { pct, pctText } from '../lib/money'
import { Button, Empty, Failed, Loading, Money, PageHead, Panel, Progress } from '../components/ui'
import { Lines } from '../components/Plan'
import { useFlows } from './Income'
import { useEvents } from './Calendar'

export function ReviewPage() {
  const { boot, toast, hidden } = useApp(), t = boot.today, cur = boot.profile.base_currency, [params, setParams] = useSearchParams(), o = useRead<Overview>('get_overview'), first = o.data?.first_date ?? null, last = shiftMonth(t, -1), want = params.get('month'), start = first ? monthOf(first) : monthOf(t)
  const m = want && /^\d{4}-(0[1-9]|1[0-2])$/.test(want) && want + '-01' <= t && want + '-01' >= start ? want + '-01' : last >= start ? last : monthOf(t), end = monthEnd(m) < t ? monthEnd(m) : t, p = shiftMonth(m, -1), pe = monthEnd(p), eve = (d: string) => iso(subDays(parseISO(d), 1)), on = !!first
  const now = useRead<Dash>('get_dashboard', { p_from: m, p_to: end }, on), was = useRead<Dash>('get_dashboard', { p_from: p, p_to: pe }, on), c = useRead<Change>('get_change', { p_from: eve(m), p_to: end }, on), b = useRead<Change>('get_change', { p_from: eve(p), p_to: pe }, on), l = useRead<Loan[]>('list_loans'), d = useRead<Debt[]>('list_debts'), g = useRead<Goal[]>('list_goals'), f = useFlows(), ev = useEvents(t, iso(addDays(parseISO(t), 30))), [busy, setBusy] = useState('')
  const all = [o, now, was, c, b, l, d, g], bad = all.find(q => q.error)
  if (bad || f.error) return <Failed error={(bad?.error ?? f.error)!} retry={() => { all.forEach(q => q.refetch()); f.retry() }} />
  if (o.data && !first) return <><PageHead title="Monthly review" /><Empty title="No month to review yet">Record your balances and your money in and out. A review writes itself at the end of each month.</Empty></>
  if (!now.data || !was.data || !c.data || !b.data || !l.data || !d.data || !g.data || !f.data || now.data.as_at !== end || c.data.to !== end || b.data.to !== pe) return <Loading />
  const r = review({ today: t, month: m, first, now: now.data, was: was.data, change: c.data, before: b.data, flows: f.data, loans: l.data, debts: d.data, goals: g.data, goalPct: x => goalPlan(x, t).pct, events: ev.data ?? [] }), go = (n: number) => setParams({ month: shiftMonth(m, n).slice(0, 7) })
  const run = async (k: 'pdf' | 'xlsx') => { setBusy(k); try { const x = reviewReport(r, cur, boot.profile.display_name, t); save(k === 'pdf' ? await toPdf(x) : await toXlsx(x), fileName(x, k)); toast('Download started') } catch (e) { toast(`The file could not be made. ${(e as Error).message}`, true) } finally { setBusy('') } }
  return <><PageHead title="Monthly review"><Button disabled={!!busy} onClick={() => run('pdf')}><FileText size={18} />{busy === 'pdf' ? 'Preparing' : 'PDF'}</Button><Button disabled={!!busy} onClick={() => run('xlsx')}><FileSpreadsheet size={18} />{busy === 'xlsx' ? 'Preparing' : 'Excel'}</Button></PageHead>
    <div className="mb-5 flex items-center gap-2"><Button aria-label="Month before" disabled={m <= start} onClick={() => go(-1)}><ChevronLeft size={19} /></Button><h2 aria-live="polite" className="min-w-40 text-center text-lg font-bold">{format(parseISO(m), 'MMMM yyyy')}</h2><Button aria-label="Next month" disabled={m >= monthOf(t)} onClick={() => go(1)}><ChevronRight size={19} /></Button>{r.unfinished && <span className="text-sm text-muted">Not finished, so far only</span>}</div>
    {hidden && <p className="mb-4 text-sm text-muted">Amounts are hidden on screen. Downloaded files show the real amounts.</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]"><div className="min-w-0 space-y-5"><Panel title="Figures"><div className="relative overflow-x-auto"><table className="w-full sm:min-w-[480px]"><thead><tr className="border-b border-line text-left text-sm text-muted"><th className="py-2 font-semibold"><span className="sr-only">Figure</span></th><th className="hidden py-2 pl-3 text-right font-semibold sm:table-cell">{r.prev ? format(parseISO(r.prev), 'MMMM') : ''}</th><th className="py-2 pl-3 text-right font-semibold">{format(parseISO(m), 'MMMM')}</th><th className="py-2 pl-3 text-right font-semibold">Change</th></tr></thead><tbody className="divide-y divide-line">{r.figures.map(x => <Row key={x.label} f={x} />)}</tbody></table></div>{!r.prev && <p className="mt-3 text-sm text-muted">This is your first month, so there is nothing earlier to compare with.</p>}</Panel>
      {r.goals.length > 0 && <Panel title="Goals today"><ul className="space-y-4">{r.goals.map(x => <li key={x.name}><p className="mb-1.5 flex justify-between gap-3"><b>{x.name}</b><span className="text-muted">{pctText(x.pct) || '0%'}</span></p><Progress value={x.pct.toNumber()} label={x.name} /></li>)}</ul></Panel>}</div>
      <div className="min-w-0 space-y-5">{reviewGroups.filter(([k]) => r[k].length > 0 || ['better', 'worse'].includes(k) && r.prev).map(([k, title, none]) => <Panel key={k} title={title}><Lines rows={r[k]} none={none} /></Panel>)}</div></div></>
}
function Row({ f }: { f: Figure }) {
  const show = (v: Figure['now']) => v === null ? '' : f.kind === 'money' ? <Money v={v} /> : pctText(v) || '0%', d = f.now && f.was ? f.now.minus(f.was) : null, up = d?.gt(0), p = d && f.kind === 'money' ? pct(d, f.was!) : null, tone = !d || d.isZero() || !f.good ? '' : up === (f.good === 'up') ? 'text-pos' : 'text-neg', Icon = up ? ArrowUp : ArrowDown
  return <tr><th scope="row" className="py-2.5 text-left font-semibold">{f.label}</th><td className="hidden py-2.5 pl-2 text-right sm:pl-3 text-muted sm:table-cell">{show(f.was)}</td><td className="py-2.5 pl-2 text-right sm:pl-3 font-bold">{f.now === null ? <span className="font-normal text-muted">Insufficient data</span> : show(f.now)}{f.was !== null && <span className="block text-xs font-normal text-muted sm:hidden">was {show(f.was)}</span>}</td><td className={`py-2.5 pl-2 text-right sm:pl-3 text-sm whitespace-nowrap ${tone}`}>{!d ? '' : d.abs().lt(0.005) ? 'Same' : <span className="inline-flex items-center gap-1"><Icon size={14} aria-label={up ? 'Up' : 'Down'} />{f.kind === 'pct' ? `${d.abs().toFixed(1)} pts` : p && p.abs().lt(1000) ? pctText(p.abs()) : <Money v={d.abs()} compact />}</span>}</td></tr>
}
