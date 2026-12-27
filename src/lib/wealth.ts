import type { Account, Asset, Bootstrap, Category, Flow, InvEvent, Investment, Json, Month } from './types'
import { D, xirr } from './money'
import { daysBetween } from './labels'
import { average, fullMonths } from './plan'

/** Latest known rate into the main currency on a day. Null when there is none: a rate is never made up. */
export function rateOn(boot: Pick<Bootstrap, 'profile' | 'rates'>, cur: string, date: string): number | null { if (cur === boot.profile.base_currency) return 1; const r = boot.rates.filter(x => x.currency === cur && x.date <= date).reduce<{ date: string; rate: string } | null>((a, b) => !a || b.date > a.date ? b : a, null); return r ? Number(r.rate) : null }

// ---------- returns ----------
type F = { date: string; amount: number }
export interface Weighted { total: number; yearly: number | null; line: { date: string; index: number }[] }
/** Links the return of each stretch between known values, so the size and timing of what you added does not matter. Flows: money in is negative, money out positive. */
function chain(start: string, marks: string[], flows: F[], at: (d: string) => number): Weighted | null {
  let index = 1; const line = [{ date: start, index: 100 }]
  for (let k = 0, a = start; k < marks.length; a = marks[k++]) {
    const b = marks[k], span = daysBetween(a, b), here = flows.filter(f => f.date > a && f.date <= b), v0 = at(a), base = v0 - here.reduce((s, f) => s + f.amount * daysBetween(f.date, b) / span, 0), gain = at(b) - v0 + here.reduce((s, f) => s + f.amount, 0)
    if (base <= 0) { if (Math.abs(gain) > 0.005 || Math.abs(v0) > 0.005) return null } else index *= Math.max(0, 1 + gain / base)
    line.push({ date: b, index: index * 100 })
  }
  const days = daysBetween(start, marks.at(-1)!)
  return { total: index - 1, yearly: days >= 365 ? index ** (365 / days) - 1 : null, line }
}
const LONG = 100, KNOWN = ['opening', 'valuation', 'earning', 'inv_close']
const flowsOf = (es: InvEvent[]) => es.map(e => ({ date: e.date, amount: Number(e.flow) }))
const valueAt = (es: InvEvent[]) => (d: string) => { let v = 0; for (const e of es) { if (e.date > d) break; v = Number(e.value) } return v }
const marksOf = (i: Investment, end: string) => [...new Set([...i.events.filter(e => KNOWN.includes(e.type)).map(e => e.date), end])].filter(d => d > i.events[0].date).sort()
/** Null means there are not enough recorded values. Large amounts moved in a stretch over 100 days long with no value update make it a guess, so it is not shown. */
export function timeWeighted(i: Investment, today: string): Weighted | null {
  const es = i.events; if (!es.length) return null
  const start = es[0].date, end = i.closed_on ?? today, at = valueAt(es), flows = flowsOf(es); if (daysBetween(start, end) < 30) return null
  const known = es.filter(e => KNOWN.includes(e.type) && e.date > start).map(e => e.date); if (!known.length) return null
  const marks = marksOf(i, end)
  for (let k = 0, a = start; k < marks.length; a = marks[k++]) { const moved = flows.filter(f => f.date > a && f.date < marks[k]).reduce((s, f) => s + Math.abs(f.amount), 0); if (daysBetween(a, marks[k]) > LONG && moved > at(a) * 0.1) return null }
  return chain(start, marks, flows, at)
}
export const moneyWeighted = (i: Investment, today: string) => xirr([...flowsOf(i.events), ...(i.closed_on ? [] : [{ date: today, amount: Number(i.value) }])])
export interface Portfolio { mwr: number | null; twr: Weighted | null; missing: string[] }
/** Everything together, in the main currency at each day's own exchange rate. */
export function portfolio(all: Investment[], boot: Bootstrap): Portfolio {
  const t = boot.today, xs = all.filter(i => i.events.length), noRate = xs.filter(i => i.currency !== boot.profile.base_currency && i.events.some(e => rateOn(boot, i.currency, e.date) === null)).map(i => i.name)
  if (!xs.length || noRate.length) return { mwr: null, twr: null, missing: noRate }
  const flows = xs.flatMap(i => flowsOf(i.events).map(f => ({ date: f.date, amount: f.amount * rateOn(boot, i.currency, f.date)! }))), fns = xs.map(i => [i, valueAt(i.events)] as const), at = (d: string) => fns.reduce((s, [i, f]) => { const v = f(d); return v ? s + v * rateOn(boot, i.currency, d)! : s }, 0)
  const start = xs.map(i => i.events[0].date).sort()[0], missing = xs.filter(i => !timeWeighted(i, t) && daysBetween(i.events[0].date, t) >= 30).map(i => i.name), marks = [...new Set([...xs.flatMap(i => marksOf(i, i.closed_on ?? t)), ...xs.map(i => i.events[0].date), t])].filter(d => d > start && d <= t).sort()
  return { mwr: xirr([...flows, { date: t, amount: at(t) }]), twr: missing.length || daysBetween(start, t) < 30 ? null : chain(start, marks, flows, at), missing }
}
/** What the same money on the same dates would be worth at a fixed yearly rate. */
export const sameMoneyAt = (flows: F[], yearly: number, today: string) => flows.reduce((s, f) => s - f.amount * (1 + yearly / 100) ** (Math.max(0, daysBetween(f.date, today)) / 365), 0)
export const investFlows = (xs: Investment[], boot: Bootstrap): F[] | null => { const out: F[] = []; for (const i of xs) for (const f of flowsOf(i.events)) { const r = rateOn(boot, i.currency, f.date); if (r === null) return null; out.push({ date: f.date, amount: f.amount * r }) } return out }
export const income = (i: Investment) => D(i.interest).plus(i.dividends).plus(i.other_income)
export const gross = (i: Investment) => D(i.earnings).plus(i.fees).plus(i.taxes)
export const inBase = (i: Investment, v: any) => D(i.value).gt(0) ? D(v).times(i.base_value).div(i.value) : D(i.contributed).gt(0) ? D(v).times(i.base_contributed).div(i.contributed) : D(v)

// ---------- projections: estimates only, never saved as records ----------
export interface Plan { start: number; monthly: number; raise: number; rate: number; compounding: number; inflation: number; fee: number; tax: number; withdraw: number; withdrawFrom: number; once: number; years: number }
export const plain: Plan = { start: 0, monthly: 0, raise: 0, rate: 0, compounding: 12, inflation: 0, fee: 0, tax: 0, withdraw: 0, withdrawFrom: 0, once: 0, years: 10 }
export interface Pt { m: number; start: number; added: number; earned: number; out: number; value: number; real: number }
/** Each month: growth, then fees and tax, then what you add, then what you take. `earned` is after fees and tax. */
export function project(x: Plan, months = Math.round(x.years * 12)): { pts: Pt[]; empty: number | null } {
  const once = Math.min(x.once, x.start), start = x.start - once, g = Math.max(1 + x.rate / 100 / x.compounding, 0) ** (x.compounding / 12) - 1, inf = (1 + x.inflation / 100) ** (1 / 12)
  let v = start, added = 0, earned = 0, out = 0, empty: number | null = null; const pts: Pt[] = [{ m: 0, start, added, earned, out, value: v, real: v }]
  for (let m = 1; m <= months; m++) {
    const e = v * g, cost = Math.min(v + e, v * x.fee / 1200 + Math.max(e, 0) * x.tax / 100), add = x.monthly * (1 + x.raise / 100) ** Math.floor((m - 1) / 12); v += e - cost + add; earned += e - cost; added += add
    const take = m > x.withdrawFrom * 12 ? Math.min(x.withdraw, v) : 0; if (x.withdraw > 0 && m > x.withdrawFrom * 12 && take < x.withdraw && empty === null) empty = m; v -= take; out += take
    pts.push({ m, start, added, earned, out, value: v, real: v / inf ** m })
  }
  return { pts, empty }
}
const CENTURY = 1200
/** Months until a target. `real` compares in today's money. Null if it is not reached within 100 years. */
export function monthsTo(x: Plan, target: number, real = false): number | null { const p = project(x, CENTURY).pts.find(p => (real ? p.real : p.value) >= target - 0.005); return p ? p.m : null }
/** What to add each month to have a target at the end of the plan, rounded up to a whole shilling. */
export function monthlyFor(x: Plan, target: number, real = false): number | null {
  const months = Math.round(x.years * 12); if (months < 1) return null
  const end = (monthly: number) => { const p = project({ ...x, monthly }, months).pts.at(-1)!; return real ? p.real : p.value }
  if (end(0) >= target) return 0
  let hi = Math.max(target, 1); for (let k = 0; end(hi) < target; k++) { if (k > 40) return null; hi *= 2 }
  let lo = 0; for (let k = 0; k < 100 && hi - lo > 1e-4; k++) { const mid = (lo + hi) / 2; if (end(mid) >= target) hi = mid; else lo = mid }
  return Math.ceil(hi - 1e-3)
}

// ---------- choices ----------
export interface Independence { born: number | null; age: number | null; lifestyle: number | null; monthly: number | null; assets: number | null; rate: number; low: number; high: number; inflation: number; withdrawal: number; raise: number }
export interface EmergencyPlan { ids: string[] | null; categories: string[] | null; amount: number | null }
export interface AllocationPlan { targets: { name: string; pct: number }[]; map: Record<string, string>; cash: boolean; property: boolean; maxShare: number | null; drift: number | null }
export interface Benchmark { name: string; rate: number }
const num = (v: unknown, d: number, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : d, opt = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null
const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null
/** Saved choices with anything missing or odd replaced, so an older save never breaks a page. */
export function planning(p: Json | null | undefined) {
  const f = p?.independence ?? {}, e = p?.emergency ?? {}, a = p?.allocation ?? {}
  return {
    independence: { born: opt(f.born, 1900, 2100), age: opt(f.age, 1, 120), lifestyle: opt(f.lifestyle, 1, 1e12), monthly: opt(f.monthly, 0, 1e12), assets: opt(f.assets, 0, 1e15), rate: num(f.rate, 10, -50, 100), low: num(f.low, 7, -50, 100), high: num(f.high, 12, -50, 100), inflation: num(f.inflation, 6, 0, 100), withdrawal: num(f.withdrawal, 4, 0.1, 100), raise: num(f.raise, 0, 0, 100) } as Independence,
    emergency: { ids: strings(e.ids), categories: strings(e.categories), amount: opt(e.amount, 1, 1e15) } as EmergencyPlan,
    allocation: { targets: (Array.isArray(a.targets) ? a.targets : []).filter((t: any) => typeof t?.name === 'string' && opt(t.pct, 0, 100) !== null).map((t: any) => ({ name: t.name, pct: t.pct })), map: Object.fromEntries(Object.entries(a.map ?? {}).filter(([, v]) => typeof v === 'string')), cash: a.cash !== false, property: a.property !== false, maxShare: opt(a.maxShare, 1, 100), drift: opt(a.drift, 0.1, 100) } as AllocationPlan,
    benchmarks: (Array.isArray(p?.benchmarks) ? p!.benchmarks : []).filter((b: any) => typeof b?.name === 'string' && opt(b.rate, -99, 1000) !== null).slice(0, 5) as Benchmark[],
    ratios: Object.fromEntries(Object.entries(p?.ratios ?? {}).filter(([, v]) => typeof v === 'number')) as Record<string, number>,
  }
}

// ---------- financial independence ----------
export interface Freedom { monthly: number; annual: number; target: number; have: number; pct: number; left: number; add: number; plan: Plan; coverage: number | null; gap: number | null; age: number | null; yearsLeft: number | null }
/** Target = yearly spending / yearly withdrawal rate. Null until there is a monthly amount to aim for. */
export function freedom(s: Independence, a: { today: string; expenses: number | null; invested: number; adding: number; passive: number | null }): Freedom | null {
  const monthly = s.lifestyle ?? a.expenses; if (!monthly || monthly <= 0) return null
  const annual = monthly * 12, target = annual / (s.withdrawal / 100), have = s.assets ?? a.invested, add = s.monthly ?? a.adding, age = s.born ? Number(a.today.slice(0, 4)) - s.born : null
  return { monthly, annual, target, have, pct: have / target * 100, left: Math.max(0, target - have), add, plan: { ...plain, start: have, monthly: add, raise: s.raise, rate: s.rate, inflation: s.inflation }, coverage: a.passive === null ? null : a.passive / monthly * 100, gap: a.passive === null ? null : Math.max(0, monthly - a.passive), age, yearsLeft: age !== null && s.age ? s.age - age : null }
}
export const averageOf = (ms: Month[], months: string[], k: keyof Month) => months.length ? ms.filter(m => months.includes(m.date)).reduce((s, m) => s + Number(m[k]), 0) / months.length : null

// ---------- emergency fund ----------
const essentialCodes = ['rent', 'food', 'transport', 'fuel', 'electricity', 'water', 'internet', 'airtime', 'healthcare', 'insurance', 'education', 'family', 'bank_charges', 'loan_interest'].map(c => 'expense.' + c)
export const essentialIds = (s: EmergencyPlan, cats: Category[]) => s.categories ?? cats.filter(c => essentialCodes.includes(c.code ?? '')).map(c => c.id)
export interface Safety { parts: { id: string; name: string; kind: 'account' | 'investment'; v: number }[]; have: number; essential: number | null; months: number | null; over: number; target: number | null; pct: number | null; targets: { n: number; v: number; left: number }[] }
/** Counts money already in your accounts and investments. Nothing is stored twice. */
export function safety(s: EmergencyPlan, a: { accounts: Account[]; investments: Investment[]; flows: Flow[]; categories: Category[]; today: string; first: string | null }): Safety {
  const on = (id: string, dflt: boolean) => s.ids ? s.ids.includes(id) : dflt
  const parts = [...a.accounts.filter(x => on(x.id, x.category === 'Emergency savings')).map(x => ({ id: x.id, name: x.name, kind: 'account' as const, v: Number(x.base_balance) })), ...a.investments.filter(i => !i.closed_on && on(i.id, false)).map(i => ({ id: i.id, name: i.name, kind: 'investment' as const, v: Number(i.base_value) }))]
  const have = parts.reduce((t, p) => t + p.v, 0), ids = new Set(essentialIds(s, a.categories)), ms = fullMonths(a.today, a.first, 6), avg = average(a.flows.filter(f => (f.flow === 'spending' || f.flow === 'cost') && (ids.has(f.category_id) || ids.has(f.parent_id ?? ''))), ms)?.toNumber() ?? null, essential = avg && avg > 0 ? avg : null, target = s.amount ?? (essential ? essential * 6 : null)
  return { parts, have, essential, over: ms.length, months: essential && parts.length ? have / essential : null, target, pct: target ? have / target * 100 : null, targets: essential ? [3, 6, 12].map(n => ({ n, v: essential * n, left: Math.max(0, essential * n - have) })) : [] }
}

// ---------- allocation ----------
export interface Holding { id: string; name: string; bucket: string; v: number; category: string; institution: string; currency: string; risk: string; liquidity: string; investment: boolean }
const land = ['Residential property', 'Commercial property', 'Rental property', 'Land']
export function holdings(s: AllocationPlan, a: { investments: Investment[]; accounts: Account[]; assets: Asset[] }): Holding[] {
  const to = (id: string, d: string) => s.map[id] ?? d, none = 'Not entered'
  return [...a.investments.filter(i => D(i.base_value).gt(0)).map(i => ({ id: i.id, name: i.name, bucket: to(i.id, i.category), v: Number(i.base_value), category: i.category, institution: i.institution || none, currency: i.currency, risk: i.risk || none, liquidity: i.liquidity || none, investment: true })),
    ...(s.property ? a.assets.filter(x => !x.sold_on && land.includes(x.category) && D(x.base_value).gt(0)).map(x => ({ id: x.id, name: x.name, bucket: to(x.id, 'Real estate'), v: Number(x.base_value), category: 'Real estate', institution: none, currency: x.currency, risk: none, liquidity: none, investment: false })) : []),
    ...(s.cash ? a.accounts.filter(x => D(x.base_balance).gt(0)).map(x => ({ id: x.id, name: x.name, bucket: to(x.id, 'Cash reserves'), v: Number(x.base_balance), category: 'Cash reserves', institution: x.institution || none, currency: x.currency, risk: none, liquidity: 'Same day', investment: false })) : [])]
}
export interface Slice { name: string; v: number; share: number; target: number | null; points: number | null; diff: number | null }
/** `extra` adds pretend money to one group, for trying out a contribution. */
export function allocate(hs: Holding[], targets: { name: string; pct: number }[], extra?: { bucket: string; v: number }): Slice[] {
  const m = new Map<string, number>(); for (const h of hs) m.set(h.bucket, (m.get(h.bucket) ?? 0) + h.v); if (extra?.bucket) m.set(extra.bucket, (m.get(extra.bucket) ?? 0) + extra.v)
  const total = [...m.values()].reduce((a, b) => a + b, 0), names = [...new Set([...targets.map(t => t.name), ...m.keys()])]
  return names.map(name => { const v = m.get(name) ?? 0, share = total ? v / total * 100 : 0, target = targets.length ? targets.find(t => t.name === name)?.pct ?? 0 : null; return { name, v, share, target, points: target === null ? null : share - target, diff: target === null ? null : v - total * target / 100 } }).sort((a, b) => b.v - a.v)
}
export const exposure = (hs: Holding[], key: 'category' | 'institution' | 'currency' | 'risk' | 'liquidity') => { const m = new Map<string, number>(); for (const h of hs) m.set(h[key], (m.get(h[key]) ?? 0) + h.v); return [...m].map(([name, v]) => ({ name, v })).sort((a, b) => b.v - a.v) }

// ---------- rental property ----------
export interface Property { asset_id: string; units: number; occupied: number; rent_day: number; rents: { from: string; amount: string }[]; tenants: Tenant[]; flows: { month: string; class: string; code: string | null; name: string; amount: string }[]; loan: { month: string; amount: string }[] }
export interface Tenant { id: string; name: string; phone: string | null; unit: string | null; rent: string | null; start_date: string | null; end_date: string | null; notes: string | null }
const next = (m: string) => { const [y, n] = m.split('-').map(Number); return n === 12 ? `${y + 1}-01-01` : `${y}-${String(n + 1).padStart(2, '0')}-01` }
/** This month's rent counts as due from its due day. `behind` below zero means rent paid ahead. */
export function rental(p: Property, a: Asset, today: string) {
  const now = today.slice(0, 8) + '01', rentAt = (m: string) => D(p.rents.filter(r => r.from <= m).at(-1)?.amount), isRent = (f: Property['flows'][number]) => f.class === 'income' && f.code === 'income.rent', add = (fs: { amount: string }[]) => fs.reduce((s, f) => s.plus(f.amount), D(0))
  let due = D(0); const from = p.rents[0]?.from ?? null; if (from) for (let m = from; m <= now; m = next(m)) if (m < now || Number(today.slice(8)) >= p.rent_day) due = due.plus(rentAt(m))
  const got = from ? add(p.flows.filter(f => isRent(f) && f.month >= from)) : D(0), firstFlow = p.flows[0]?.month ?? from, year = fullMonths(today, firstFlow, 12), inYear = <T extends { month: string }>(xs: T[]) => xs.filter(x => year.includes(x.month)), months = year.length
  const gross = add(inYear(p.flows).filter(f => f.class === 'income')), costs = add(inYear(p.flows).filter(f => f.class === 'expense')), loan = add(inYear(p.loan)), scale = months ? 12 / months : 0, value = D(a.value), paid = a.purchase_price ? D(a.purchase_price).plus(a.events[0]?.type === 'asset_buy' ? D(a.spent).minus(a.events[0].value) : a.spent) : null
  const yearly = months ? { gross: gross.times(scale), costs: costs.times(scale), net: gross.minus(costs).times(scale) } : null, over = (v: ReturnType<typeof D> | null, by: ReturnType<typeof D> | null) => v && by?.gt(0) ? v.div(by).times(100) : null
  return { rent: rentAt(now), collected: add(p.flows.filter(f => isRent(f) && f.month === now)), behind: due.minus(got), from, months, yearly, grossYield: over(yearly?.gross ?? null, value), netYield: over(yearly?.net ?? null, value), onCost: over(yearly?.net ?? null, paid), cash: months ? gross.minus(costs).minus(loan).div(months) : null,
    paid, growth: paid && value.minus(paid), equity: a.liability_owed && a.liability_currency === a.currency ? value.minus(a.liability_owed) : a.liability_id ? null : value, costNames: [...inYear(p.flows).filter(f => f.class === 'expense').reduce((m, f) => m.set(f.name, (m.get(f.name) ?? D(0)).plus(f.amount)), new Map<string, ReturnType<typeof D>>())].map(([name, v]) => ({ name, v })).sort((x, y) => y.v.cmp(x.v)) }
}
