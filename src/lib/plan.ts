import { addDays, addMonths, endOfMonth, format, getDate, parseISO, startOfMonth } from 'date-fns'
import Decimal from 'decimal.js'
import { D, sum } from './money'
import { daysBetween } from './labels'
import type { Added, BudgetData, Flow, Goal, Investment } from './types'

export const iso = (d: Date) => format(d, 'yyyy-MM-dd')
export const monthOf = (d: string) => d.slice(0, 8) + '01'
export const shiftMonth = (d: string, n: number) => iso(addMonths(startOfMonth(parseISO(d)), n))
export const monthEnd = (d: string) => iso(endOfMonth(parseISO(d)))
const MONTH = 365.25 / 12, max0 = (d: Decimal) => (d.isNegative() ? D(0) : d)

export interface GoalPlan { done: Decimal; total: Decimal; left: Decimal; pct: Decimal; reached: boolean; daysLeft: number | null; monthly: Decimal | null; weekly: Decimal | null; eta: string | null; basis: 'plan' | 'pace' | null; pace: 'ahead' | 'on' | 'behind' | null }
/** Where a goal stands. Clearing debt counts down to zero, everything else counts up to its target. */
export function goalPlan(g: Goal, today: string): GoalPlan {
  const down = g.kind === 'debt_free', now = D(g.current), start = D(g.start_amount), total = down ? start : D(g.target_amount), done = down ? max0(start.minus(now)) : max0(now), left = down ? max0(now) : max0(total.minus(now)), reached = left.isZero()
  const pct = reached ? D(100) : total.isZero() ? D(0) : Decimal.min(done.div(total).times(100), 99.99), daysLeft = g.target_date ? daysBetween(today, g.target_date) : null
  // Growth is only assumed for money that is invested or saved, never for income or debt.
  const r = ['passive', 'debt_free'].includes(g.kind) || !g.expected_return ? 0 : Math.pow(1 + Number(g.expected_return) / 100, 1 / 12) - 1
  let monthly: Decimal | null = null
  if (!reached && daysLeft !== null && daysLeft > 0) { const m = Math.max(daysLeft / MONTH, 1), f = Math.pow(1 + r, m); monthly = max0(r ? total.minus(now.times(f)).times(r).div(f - 1) : left.div(m)).toDecimalPlaces(2, Decimal.ROUND_UP) }
  const gone = daysBetween(g.start_date, today), moved = down ? start.minus(now) : now.minus(start), planned = g.monthly_target ? D(g.monthly_target) : null, pay = planned ?? (gone >= 30 ? moved.div(gone / MONTH) : D(0))
  let eta: string | null = null
  if (!reached && (pay.gt(0) || (planned && r > 0))) { let v = down ? left : now, n = 0; while (n < 1200 && (down ? v.gt(0) : v.lt(total))) { v = down ? v.minus(pay) : v.times(1 + (planned ? r : 0)).plus(pay); n++ } if (n < 1200) eta = iso(addMonths(parseISO(today), n)) }
  let pace: GoalPlan['pace'] = null
  if (!reached && g.target_date) { const span = daysBetween(g.start_date, g.target_date), way = down ? start : total.minus(start), ahead = way.lte(0) ? 1 : moved.div(way).toNumber() - gone / span; pace = daysLeft! < 0 ? 'behind' : ahead > 0.05 ? 'ahead' : ahead < -0.05 ? 'behind' : 'on' }
  return { done, total, left, pct, reached, daysLeft, monthly, weekly: monthly && monthly.div(MONTH / 7).toDecimalPlaces(2, Decimal.ROUND_UP), eta, basis: eta ? (planned ? 'plan' : 'pace') : null, pace }
}

/** Monthly budget totals. A subcategory with its own budget sits inside its main category's, so it is not added again. */
export function budgetTotals(b: BudgetData) {
  const lines = b.lines.filter(l => l.period === 'month'), has = new Set(lines.map(l => l.category_id)), parent = new Map(b.categories.map(c => [c.id, c.parent_id])), top = lines.filter(l => !has.has(parent.get(l.category_id) ?? ''))
  const budget = sum(top.map(l => l.available)), used = sum(top.map(l => l.spent)), spent = sum(b.categories.map(c => c.spent)), now = b.month === monthOf(b.today), dim = getDate(endOfMonth(parseISO(b.month))), days = now ? getDate(parseISO(b.today)) : dim
  // What usually still comes after this day of the month, so rent on the 1st does not distort it.
  const later = b.usual_months > 0 ? sum(b.categories.map(c => c.later ?? 0)) : null, likely = !now ? null : later ? spent.plus(later) : days >= 7 ? spent.div(days).times(dim).toDecimalPlaces(2) : null
  return { budget, used, left: budget.minus(used), spent, daily: b.month > b.today ? D(0) : spent.div(days).toDecimalPlaces(2), likely, basis: later ? 'usual' as const : 'pace' as const, unbudgeted: b.categories.filter(c => D(c.spent).gt(0) && !has.has(c.id) && !has.has(c.parent_id ?? '')) }
}

/** One date of a bill, with its amount in the main currency. */
export interface BillDate { amount: Decimal.Value; category_id: string | null; state: 'recorded' | 'done' | 'skipped' | null }
/** What a month is expected to cost: spent already, bills not yet paid, and what is left of the everyday amounts.
 *  A bill waiting in a category that also has a budget uses up that budget, so it is never counted twice. */
export function monthPlan(b: BudgetData, bills: BillDate[], parents: Map<string, string | null>) {
  const open = bills.filter(x => !x.state), lines = b.lines.filter(l => l.period === 'month'), has = new Set(lines.map(l => l.category_id)), spent = sum(b.categories.map(c => c.spent)), toPay = sum(open.map(x => x.amount))
  const within = (l: { category_id: string }) => sum(open.filter(x => x.category_id && (x.category_id === l.category_id || parents.get(x.category_id) === l.category_id)).map(x => x.amount))
  const everyday = sum(lines.filter(l => !has.has(parents.get(l.category_id) ?? '')).map(l => max0(D(l.available).minus(l.spent).minus(within(l)))))
  return { spent, toPay, everyday, expected: spent.plus(toPay).plus(everyday) }
}
/** What a repeating amount comes to in an average month. */
export const perMonth = (amount: Decimal.Value, unit: 'once' | 'day' | 'week' | 'month', every: number) => unit === 'once' ? D(0) : D(amount).div(every).times(unit === 'month' ? 1 : unit === 'week' ? MONTH / 7 : MONTH).toDecimalPlaces(2)
/** Balances entered as "what I already have" after one day and up to another. They move the starting point, so they are never growth. */
export const addedBetween = (xs: Added[], after: string, to: string, only: (x: Added) => boolean = () => true) => sum(xs.filter(x => x.date > after && x.date <= to && only(x)).map(x => x.amount))

/** The last three complete months, or as many as there are since the first record. */
export function fullMonths(today: string, first: string | null, most = 3) { const out: string[] = []; for (let k = 1; k <= most; k++) { const m = shiftMonth(today, -k); if (!first || m < monthOf(first)) break; out.push(m) } return out }
export const between = (fs: Flow[], a: string, b: string) => fs.filter(f => f.date >= a && f.date <= b)
export const totalOf = (fs: Flow[]) => sum(fs.map(f => f.amount))
export const weekStart = (d: string) => { const x = parseISO(d); return iso(addDays(x, -((x.getDay() + 6) % 7))) }
export function groupBy(fs: Flow[], key: (f: Flow) => string) { const m = new Map<string, Decimal>(); for (const f of fs) m.set(key(f), (m.get(key(f)) ?? D(0)).plus(f.amount)); return [...m].map(([name, v]) => ({ name, v })).sort((a, b) => b.v.cmp(a.v)) }
export const average = (fs: Flow[], months: string[]) => months.length ? totalOf(fs.filter(f => months.includes(monthOf(f.date)))).div(months.length).toDecimalPlaces(2) : null
/** The last three full months against the three before. Null until there are six. */
export function growth(fs: Flow[], today: string, first: string | null) { const m = fullMonths(today, first, 6); if (m.length < 6) return null; const of = (ms: string[]) => totalOf(fs.filter(f => ms.includes(monthOf(f.date)))), was = of(m.slice(3)), now = of(m.slice(0, 3)); return was.isZero() ? null : now.minus(was).div(was).times(100) }
/** Expected monthly passive income: stated interest rates where there are any, otherwise what each source paid over the last full year. */
export function futurePassive(passive: Flow[], invs: Investment[], today: string, first: string | null) {
  const rated = invs.filter(i => !i.closed_on && i.rate && D(i.value).gt(0)), ids = new Set(rated.map(i => i.id)), closed = new Set(invs.filter(i => i.closed_on).map(i => i.id)), months = fullMonths(today, first, 12)
  return sum(rated.map(i => D(i.base_value).times(i.rate!).div(1200))).plus(average(passive.filter(f => !ids.has(f.source_id ?? '') && !closed.has(f.source_id ?? '')), months) ?? 0).toDecimalPlaces(2)
}
