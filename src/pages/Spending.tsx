import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { useApp, useRead } from '../lib/app'
import type { BudgetData, BudgetLine } from '../lib/types'
import { budgetTotals, monthEnd, monthOf, shiftMonth } from '../lib/plan'
import { D, pct, pctText } from '../lib/money'
import { Button, Empty, Failed, Loading, Money, PageHead, Panel, Progress, Stat, Stats } from '../components/ui'
import { BarList, MonthBars } from '../components/Charts'
import { useForms } from '../components/FormHost'
import { TxnList } from '../components/Transactions'
import { top, useFlows } from './Income'

export function BudgetRow({ l, edit }: { l: BudgetLine; edit?(): void }) {
  const p = pct(l.spent, l.available) ?? D(0), left = D(l.available).minus(l.spent), over = left.isNegative(), near = !over && l.alerts.some(a => p.gte(a))
  return <li className="py-3"><div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-semibold">{l.name}{l.period === 'year' && <span className="font-normal text-muted"> (this year)</span>}</span><span className="text-sm"><b><Money v={l.spent} compact /></b> <span className="text-muted">of <Money v={l.available} compact /></span></span></div>
    <Progress value={p.toNumber()} label={`${l.name}: share of budget used`} tone={over ? 'neg' : near ? 'warn' : 'brand'} />
    <div className="mt-1.5 flex items-center justify-between gap-3 text-sm"><span className={over ? 'font-semibold text-neg' : near ? 'font-semibold text-warn' : 'text-muted'}>{over ? <>Over by <Money v={left.abs()} /></> : <><Money v={left} /> left, {pctText(p) || '0%'} used</>}{D(l.carried).gt(0) && <span className="block font-normal text-muted">Includes <Money v={l.carried} /> carried forward</span>}</span>{edit && <Button small look="quiet" aria-label={`Change the ${l.name} budget`} onClick={edit}>Change</Button>}</div></li>
}
export function SpendingPage() {
  const { boot } = useApp(), t = boot.today, cur = boot.profile.base_currency, form = useForms(), [m, setM] = useState(monthOf(t)), q = useRead<BudgetData>('get_budgets', { p_month: m }), fl = useFlows(), bad = q.error ?? fl.error
  if (bad) return <Failed error={bad} retry={() => { q.refetch(); fl.retry() }} />; if (!q.data || !fl.data) return <Loading />
  const b = q.data, x = budgetTotals(b), now = m === monthOf(t), spend = fl.data.filter(f => f.flow === 'spending' || f.flow === 'cost'), monthly = b.lines.filter(l => l.period === 'month'), yearly = b.lines.filter(l => l.period === 'year'), used = pct(x.used, x.budget), usual = new Map(b.categories.map(c => [c.id, c.usual])), name = format(parseISO(m), 'MMMM yyyy')
  const edit = (l: BudgetLine) => form('budget', { category_id: l.category_id, period: l.period, amount: D(l.amount).toFixed(), rollover: l.rollover, alerts: l.alerts.join(', '), from: now ? undefined : m }), set = (id: string) => form('budget', { category_id: id, amount: D(usual.get(id) ?? 0).gt(0) ? D(usual.get(id)).toDecimalPlaces(0).toFixed() : '' })
  return <><PageHead title="Spending" note="Transfers, investing, lending and paying back a loan are not spending"><Button onClick={() => form('budget')}>Set a budget</Button><Button look="primary" onClick={() => form('expense')}>Add expense</Button></PageHead>
    <div className="mb-5 flex items-center gap-2"><Button small aria-label="Earlier month" onClick={() => setM(shiftMonth(m, -1))}><ChevronLeft size={18} /></Button><b className="min-w-36 text-center" aria-live="polite">{name}</b><Button small aria-label="Later month" disabled={now} onClick={() => setM(shiftMonth(m, 1))}><ChevronRight size={18} /></Button>{!now && <Button small look="quiet" onClick={() => setM(monthOf(t))}>This month</Button>}</div>
    <div className="space-y-5"><Panel><Stats><Stat label="Spent"><Money v={x.spent} /></Stat>{monthly.length > 0 && <><Stat label="Total budget"><Money v={x.budget} /></Stat><Stat label={x.left.isNegative() ? 'Over budget' : 'Left in budget'} note={used ? `${pctText(used) || '0%'} used` : undefined}><Money v={x.left.abs()} /></Stat></>}<Stat label="Average a day"><Money v={x.daily} /></Stat>{now && <Stat label="Likely by month end" note={x.likely ? (x.basis === 'usual' ? 'Adds what you usually spend after this day' : 'At this month’s pace so far') : undefined}>{x.likely ? <Money v={x.likely} /> : 'Insufficient data'}</Stat>}</Stats></Panel>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Budgets">{!b.lines.length ? <Empty title={now ? 'No budgets yet' : `No budgets in ${name}`} action={now ? <Button look="primary" onClick={() => form('budget')}>Set a budget</Button> : undefined}>Give a category a limit and you will be told as you get close to it.</Empty> : <ul className="divide-y divide-line">{[...monthly, ...yearly].map(l => <BudgetRow key={l.category_id + l.period} l={l} edit={() => edit(l)} />)}</ul>}
          {x.unbudgeted.length > 0 && b.lines.length > 0 && <div className="mt-4 border-t border-line pt-4"><h3 className="mb-1 font-semibold">Spending without a budget</h3><ul>{x.unbudgeted.map(c => <li key={c.id} className="flex min-h-11 items-center justify-between gap-3"><span className="min-w-0 truncate">{c.name}</span><span className="flex shrink-0 items-center gap-2"><Money v={c.spent} />{now && <Button small look="quiet" aria-label={`Set a budget for ${c.name}`} onClick={() => set(c.id)}>Set</Button>}</span></li>)}</ul></div>}</Panel>
        <div className="space-y-5"><Panel title="Where it went">{x.spent.gt(0) ? <BarList rows={top(b.categories.map(c => ({ name: c.name, v: D(c.spent) })).sort((a, z) => z.v.cmp(a.v)), 10)} cur={cur} label={`Spending by category in ${name}`} /> : <p className="text-muted">Nothing spent in {name}.</p>}</Panel><Panel title="Spending each month">{spend.length ? <MonthBars data={spend.map(f => ({ date: f.date, v: f.amount }))} series={[{ key: 'v', label: 'Spent' }]} cur={cur} label="Spending each month" /> : <p className="text-muted">Nothing recorded yet.</p>}</Panel></div></div>
      <Panel title={`Expenses in ${name}`}><TxnList filter={{ types: ['expense'], from: m, to: monthEnd(m) }} empty={<p className="text-muted">No expenses recorded in {name}.</p>} /></Panel></div></>
}
