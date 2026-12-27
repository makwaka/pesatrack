import { addDays, addMonths, format, parseISO } from 'date-fns'
import Decimal from 'decimal.js'
import { D } from './money'
import type { Debt } from './types'

const iso = (d: Date) => format(d, 'yyyy-MM-dd')
export const freqLabel: Record<Debt['frequency'], string> = { once: 'One payment', weekly: 'Every week', fortnightly: 'Every two weeks', monthly: 'Every month', quarterly: 'Every three months', yearly: 'Every year' }
const perYear = { once: 0, weekly: 52, fortnightly: 26, monthly: 12, quarterly: 4, yearly: 1 }
/** The nth scheduled date. Counted from the first so 31 Jan gives 28 Feb then 31 Mar. */
const nth = (d: Debt, n: number) => { const f = parseISO(d.first_payment!); return iso(d.frequency === 'weekly' ? addDays(f, 7 * n) : d.frequency === 'fortnightly' ? addDays(f, 14 * n) : addMonths(f, n * (12 / perYear[d.frequency]))) }
/** Yearly interest on the reducing balance, as a fraction. Fixed interest has none: it is already a known amount. */
export const yearlyRate = (d: Debt) => d.interest_type === 'percent_year' ? D(d.interest_value).div(100) : d.interest_type === 'percent_month' ? D(d.interest_value).div(100).times(12) : D(0)
export const monthlyPayment = (d: Debt) => d.state === 'open' && d.installment ? D(d.installment).times(perYear[d.frequency]).div(12) : D(0)
export const totalOwed = (d: Debt) => D(d.owed).plus(d.interest_due)

/** The next date money is due, or null. A payment made up to half a period early counts for the coming date. */
export function nextPayment(d: Debt): { date: string; amount: Decimal } | null {
  if (d.state !== 'open') return null
  if (d.frequency === 'once' || !d.first_payment || !d.installment) return d.due ? { date: d.due, amount: totalOwed(d) } : null
  const half = Math.floor(365 / perYear[d.frequency] / 2), after = d.last_paid ? iso(addDays(parseISO(d.last_paid), half)) : ''
  let n = 0; while (n < 5000 && (nth(d, n) <= after || nth(d, n) < d.date_borrowed)) n++
  return { date: nth(d, n), amount: Decimal.min(d.installment, totalOwed(d)) }
}
export interface Line { date: string; payment: Decimal; interest: Decimal; principal: Decimal; left: Decimal }
/** Expected repayments from today's balance. `clears` is false when the instalment does not cover the interest. */
export function schedule(d: Debt): { lines: Line[]; clears: boolean } {
  const next = nextPayment(d); if (!next) return { lines: [], clears: false }
  let left = D(d.owed), known = D(d.interest_due); const lines: Line[] = []
  if (d.frequency === 'once' || !d.installment) return { lines: [{ date: next.date, payment: totalOwed(d), interest: known, principal: left, left: D(0) }], clears: true }
  const r = yearlyRate(d).div(perYear[d.frequency]), start = left; let n = 0; while (nth(d, n) < next.date) n++
  const fixedShare = r.isZero() && start.gt(0) ? known.div(start.plus(known)) : null
  for (let k = 0; k < 1200 && left.plus(known).gt(0); k++) {
    // reducing balance: interest first. Fixed interest: spread evenly over the instalments.
    const due = r.isZero() ? known : left.times(r).toDecimalPlaces(2).plus(k === 0 ? known : 0); if (k === 0 && !r.isZero()) known = D(0)
    const pay = Decimal.min(d.installment, left.plus(due))
    const interest = pay.eq(left.plus(due)) ? due : fixedShare ? Decimal.min(pay.times(fixedShare).toDecimalPlaces(2), due) : Decimal.min(pay, due), principal = pay.minus(interest)
    if (principal.lte(0)) return { lines, clears: false }
    if (r.isZero()) known = known.minus(interest)
    left = left.minus(principal); lines.push({ date: nth(d, n + k), payment: pay, interest, principal, left })
  }
  return { lines, clears: left.lte(0) }
}
/** Splits a payment the way lenders usually do. Only a suggestion: the statement decides. */
export function splitPayment(d: Debt, amount: Decimal.Value, owed: Decimal, interestDue: Decimal) {
  const a = D(amount); if (a.gte(owed.plus(interestDue))) return { principal: owed, interest: interestDue }
  const i = yearlyRate(d).isZero() ? a.times(interestDue).div(Decimal.max(owed.plus(interestDue), 1)).toDecimalPlaces(2) : Decimal.min(a, interestDue)
  return { principal: a.minus(i), interest: i }
}
export type Method = 'snowball' | 'avalanche' | 'custom'
/** Month-by-month payoff in the main currency: every debt gets its usual payment, and anything spare goes to one debt at a time. */
export function payoff(debts: Debt[], extra: Decimal.Value, method: Method, order: string[], today: string) {
  const xs = debts.filter(d => d.state === 'open' && totalOwed(d).gt(0)).map(d => ({ id: d.id, name: d.lender, left: (yearlyRate(d).isZero() ? totalOwed(d) : D(d.owed)).times(d.fx), known: yearlyRate(d).isZero() ? D(d.interest_due).times(d.fx) : D(0), r: yearlyRate(d).div(12), min: monthlyPayment(d).times(d.fx), done: 0 }))
  let interest = xs.reduce((s, x) => s.plus(x.known), D(0)); const budget = xs.reduce((s, x) => s.plus(x.min), D(extra)), pos = (id: string) => { const i = order.indexOf(id); return i < 0 ? 999 : i }
  const queue = () => xs.filter(x => x.left.gt(0)).sort((a, b) => method === 'snowball' ? a.left.cmp(b.left) : method === 'avalanche' ? b.r.cmp(a.r) || a.left.cmp(b.left) : pos(a.id) - pos(b.id))
  const first = queue()[0]?.id
  let m = 0
  for (; m < 600 && xs.some(x => x.left.gt(0)); ) {
    m++; let pot = budget
    for (const x of xs) if (x.left.gt(0)) { const i = x.left.times(x.r).toDecimalPlaces(2); interest = interest.plus(i); x.left = x.left.plus(i) }
    for (const x of xs) { const p = Decimal.min(x.min, x.left, pot); x.left = x.left.minus(p); pot = pot.minus(p) }
    for (const x of queue()) { if (pot.lte(0)) break; const p = Decimal.min(pot, x.left); x.left = x.left.minus(p); pot = pot.minus(p) }
    for (const x of xs) if (x.left.lte(0) && !x.done) x.done = m
  }
  const clears = xs.every(x => x.left.lte(0))
  return { clears, months: m, date: clears ? iso(addMonths(parseISO(today), m)) : null, interest, first, steps: xs.map(x => ({ id: x.id, name: x.name, months: x.done })).sort((a, b) => a.months - b.months), budget }
}
