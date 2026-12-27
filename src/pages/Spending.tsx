import { useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { useApp, useRead } from '../lib/app'
import type { BudgetData, BudgetLine, Overview, Schedule, Txn } from '../lib/types'
import { budgetTotals, monthEnd, monthOf, monthPlan, shiftMonth } from '../lib/plan'
import { D, pct, pctText, sum } from '../lib/money'
import { Button, Failed, Loading, Money, PageHead, Panel, Progress, Stat } from '../components/ui'
import { BarList } from '../components/Charts'
import { BillIdeas, BillRow } from '../components/Bills'
import { useForms } from '../components/FormHost'
import { TxnList } from '../components/Transactions'
import { EventRow, useEvents } from './Calendar'
import { top } from './Income'

export function BudgetRow({ l, edit }: { l: BudgetLine; edit?(): void }) {
  const p = pct(l.spent, l.available) ?? D(0), left = D(l.available).minus(l.spent), over = left.isNegative(), near = !over && l.alerts.some(a => p.gte(a))
  return <li className="py-3"><div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-semibold">{l.name}{l.period === 'year' && <span className="font-normal text-muted"> (this year)</span>}</span><span className="text-sm"><b><Money v={l.spent} compact /></b> <span className="text-muted">of <Money v={l.available} compact /></span></span></div>
    <Progress value={p.toNumber()} label={`${l.name}: share of budget used`} tone={over ? 'neg' : near ? 'warn' : 'brand'} />
    <div className="mt-1.5 flex items-center justify-between gap-3 text-sm"><span className={over ? 'font-semibold text-neg' : near ? 'font-semibold text-warn' : 'text-muted'}>{over ? <>Over by <Money v={left.abs()} /></> : <><Money v={left} /> left, {pctText(p) || '0%'} used</>}{D(l.carried).gt(0) && <span className="block font-normal text-muted">Includes <Money v={l.carried} /> carried forward</span>}</span>{edit && <Button small look="quiet" aria-label={`Change the ${l.name} budget`} onClick={edit}>Change</Button>}</div></li>
}
/** Everyday amounts most people start with. */
const everydayIdeas: [string, string][] = [['Food', 'expense.food'], ['Transport', 'expense.transport'], ['Miscellaneous', 'expense.other']]

/** A month in two lists: what is still to pay and what has been paid. */
export function SpendingPage() {
  const { boot } = useApp(), t = boot.today, cur = boot.profile.base_currency, form = useForms(), [m, setM] = useState(monthOf(t)), now = m === monthOf(t), ahead = m > t, end = monthEnd(m), name = format(parseISO(m), 'MMMM yyyy')
  // this month also shows bills still unpaid from the months before
  const q = useRead<BudgetData>('get_budgets', { p_month: m }), sq = useRead<Schedule[]>('list_schedules'), ev = useEvents(now ? shiftMonth(m, -3) : m, end), o = useRead<Overview>('get_overview'), tq = useRead<{ rows: Txn[] }>('list_transactions', { f: { types: ['expense'], from: m, to: end, limit: 2000 } })
  const bad = q.error ?? sq.error ?? ev.error ?? o.error ?? tq.error
  if (bad) return <Failed error={bad} retry={() => { [q, sq, o, tq].forEach(x => x.refetch()); ev.retry() }} />
  if (!q.data || !sq.data || !ev.data || !o.data || !tq.data || q.data.month !== m) return <Loading />

  const b = q.data, x = budgetTotals(b), parents = new Map(boot.categories.map(c => [c.id, c.parent_id])), id = (code: string) => boot.categories.find(c => c.code === code)?.id
  const base = (v: string | undefined, c?: string | null) => D(v).times(!c || c === cur ? 1 : boot.rates.find(r => r.currency === c)?.rate ?? 0) // the newest rate comes first
  const inMonth = ev.data.filter(e => e.date <= end && (e.date >= m || (now && !e.state))), bills = inMonth.filter(e => e.schedule?.type === 'expense'), open = bills.filter(e => !e.state).sort((a, z) => a.date.localeCompare(z.date)), skipped = bills.filter(e => e.state === 'skipped'), loans = inMonth.filter(e => e.debt)
  const plan = monthPlan(b, bills.map(e => ({ amount: base(e.amount, e.cur), category_id: e.schedule!.payload.category_id ?? null, state: e.state })), parents), toPay = plan.toPay.plus(sum(loans.map(e => base(e.amount, e.cur)))), total = plan.spent.plus(toPay).plus(plan.everyday)
  const waiting = new Set(open.map(e => e.schedule!.id)), later = now ? sq.data.filter(s => s.type === 'expense' && (s.next || s.paused) && !waiting.has(s.id)) : [], extra = plan.spent.minus(sum(tq.data.rows.map(r => base(r.amount, r.currency))))
  const lines = [...b.lines.filter(l => l.period === 'month'), ...b.lines.filter(l => l.period === 'year')], has = new Set(b.lines.map(l => l.category_id)), left = D(o.data.spendable).minus(toPay).minus(plan.everyday)
  const start = now ? {} : { from: m }, last = shiftMonth(t, 12), edit = (l: BudgetLine) => form('budget', { category_id: l.category_id, period: l.period, amount: D(l.amount).toFixed(), rollover: l.rollover, alerts: l.alerts.join(', '), ...start })
  const set = (category_id?: string, amount = '') => form('budget', { category_id, amount, ...start }), usually = (c: string) => { const u = D(b.categories.find(k => k.id === c)?.usual); return u.gt(0) ? u.toDecimalPlaces(0).toFixed() : '' }
  const ideas = everydayIdeas.map(([l, code]) => [l, id(code)] as const).filter(([, c]) => c && !has.has(c))
  const addDue = () => form('spending', { status: 'due', start_date: ahead ? m : '' }), addPaid = () => form('spending', { status: 'paid', date: now ? t : end })
  const Total = ({ v }: { v: Parameters<typeof Money>[0]['v'] }) => <span className="font-normal text-muted"><Money v={v} /></span>

  return <><PageHead title="Spending and bills"><div className="flex items-center gap-2">{!now && <Button small look="quiet" onClick={() => setM(monthOf(t))}>This month</Button>}<Button small aria-label="Earlier month" onClick={() => setM(shiftMonth(m, -1))}><ChevronLeft size={18} /></Button><b className="min-w-32 text-center" aria-live="polite">{name}</b><Button small aria-label="Later month" disabled={m >= last} onClick={() => setM(shiftMonth(m, 1))}><ChevronRight size={18} /></Button></div></PageHead>
    <div className="space-y-4">
      <Panel><dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{!ahead && <Stat label="Paid"><Money v={plan.spent} /></Stat>}{(now || ahead) && <Stat label="Still to pay"><Money v={toPay} /></Stat>}{(now || ahead) && <Stat label="Expected for the month" note={plan.everyday.gt(0) ? <>Includes <Money v={plan.everyday} compact /> left in your budgets</> : undefined}><Money v={total} /></Stat>}{!now && !ahead && <Stat label="Average a day"><Money v={x.daily} /></Stat>}</dl>
        {now && (toPay.gt(0) || plan.everyday.gt(0)) && <p className="mt-3 border-t border-line pt-3 text-sm">You have <b><Money v={o.data.spendable} /></b> available to spend. After what is still expected this month, {left.isNegative() ? <b className="text-neg">you would be <Money v={left.abs()} /> short</b> : <><b><Money v={left} /></b> would be left</>}.</p>}</Panel>
      <div className={`grid items-start gap-4 ${now ? 'lg:grid-cols-2' : ''}`}>
        {(now || ahead || open.length > 0) && <Panel title={<>Still to pay {toPay.gt(0) && <Total v={toPay} />}</>} action={<Button small onClick={addDue}><Plus size={16} />Add</Button>}>
          {open.length + loans.length > 0 ? <ul className="divide-y divide-line">{[...open, ...loans].sort((a, z) => a.date.localeCompare(z.date)).map(e => e.schedule ? <BillRow key={e.key} s={e.schedule} e={e} /> : <EventRow key={e.key} e={e} dated />)}</ul> : <p className="py-2 text-muted">{now ? 'Nothing left to pay this month.' : `Nothing to pay in ${name} yet.`}</p>}
          {!sq.data.some(s => s.type === 'expense') && <div className="mt-2 rounded-xl bg-sunk p-4"><p className="font-bold">What do you pay every month?</p><p className="mb-3 text-muted">Add each bill once. It comes back here every time it is due.</p><BillIdeas /></div>}
          {skipped.length > 0 && <ul className="divide-y divide-line border-t border-line">{skipped.map(e => <BillRow key={e.key} s={e.schedule!} e={e} />)}</ul>}
          {later.length > 0 && <div className="mt-2 border-t border-line pt-3"><h3 className="font-semibold">After this month</h3><ul className="divide-y divide-line">{later.map(s => <BillRow key={s.id} s={s} />)}</ul></div>}</Panel>}
        {!ahead && <Panel title={<>Paid <Total v={plan.spent} /></>} action={<Button small look="primary" onClick={addPaid}><Plus size={16} />Add</Button>}>
          <TxnList filter={{ types: ['expense'], from: m, to: end }} empty={<p className="py-2 text-muted">Nothing paid in {name} yet. Transfers, investing and lending are not spending, so they are not listed here.</p>} />
          {extra.gte(0.01) && <p className="mt-2 border-t border-line pt-3 text-sm text-muted">The total also has <Money v={extra} /> of fees, tax and loan interest.</p>}</Panel>}</div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Budgets" action={lines.length > 0 && <Button small onClick={() => set()}>Set a budget</Button>}>
          {lines.length ? <ul className="divide-y divide-line">{lines.map(l => <BudgetRow key={l.category_id + l.period} l={l} edit={() => edit(l)} />)}</ul> : <><p className="mb-3 text-muted">Optional. Set a monthly limit for things without a due date, and you are told as you get close.</p><div className="flex flex-wrap gap-2">{ideas.map(([l, c]) => <Button key={c} small onClick={() => set(c, usually(c!))}>{l}</Button>)}<Button small onClick={() => set()}>Something else</Button></div></>}</Panel>
        {!ahead && <Panel title="Where it went">{x.spent.gt(0) ? <BarList rows={top(b.categories.map(c => ({ name: c.name, v: D(c.spent) })).sort((a, z) => z.v.cmp(a.v)), 8)} cur={cur} label={`Spending by category in ${name}`} /> : <p className="text-muted">Nothing spent in {name}.</p>}</Panel>}</div></div></>
}
