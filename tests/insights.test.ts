import { beforeAll, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser } from './harness'
import { seedDemo } from '../src/lib/demo'
import { alerts, insights, plainText, ratios, review, reviewReport } from '../src/lib/insights'
import { allocate, averageOf, freedom, holdings, planning, portfolio, rental, safety } from '../src/lib/wealth'
import { prefsOf } from '../src/lib/agenda'
import { fullMonths, goalPlan, monthEnd, monthOf, shiftMonth } from '../src/lib/plan'
import { toCsv, toSheet } from '../src/lib/export'

const today = '2026-12-27', n = (x: any) => Math.round(Number(x) * 100) / 100
describe('what the demo says about itself', () => {
  let u: Awaited<ReturnType<typeof newUser>>, boot: any, inv: any[], accounts: any[], assets: any[], loans: any[], debts: any[], goals: any[], flows: any[], dash: any, over: any, plan: ReturnType<typeof planning>
  beforeAll(async () => {
    const db: PGlite = await newDb(); await db.exec(`create or replace function app.today() returns date language sql stable as $$ select date '${today}' $$`); u = await newUser(db); await seedDemo((a, p) => u.act(a, p), today, (await u.read('get_bootstrap')).categories)
    for (const f of [async () => { boot = await u.read('get_bootstrap') }, async () => { inv = await u.read('list_investments') }, async () => { accounts = await u.read('list_accounts') }, async () => { assets = await u.read('list_assets') }, async () => { loans = await u.read('list_loans') }, async () => { debts = await u.read('list_debts') }, async () => { goals = await u.read('list_goals') }, async () => { over = await u.read('get_overview') }]) await f()
    flows = await u.read('get_flows', over.first_date, today); dash = await u.read('get_dashboard', shiftMonth(today, -12), today); plan = planning(boot.profile.planning)
  }, 90000)
  const parts = () => { const hs = holdings(plan.allocation, { investments: inv, accounts, assets }), three = fullMonths(today, over.first_date, 3), avg = (k: any) => averageOf(dash.months, three, k); return { hs, slices: allocate(hs, plan.allocation.targets), safe: safety(plan.emergency, { accounts, investments: inv, flows, categories: boot.categories, today, first: over.first_date }), free: freedom(plan.independence, { today, expenses: avg('expenses'), invested: 2500000, adding: avg('contributed')!, passive: avg('passive') })! } }
  test('emergency fund 83.3% and independence 8.3%, as in the sample dashboard', () => { const { safe, free } = parts(); expect([safe.have, n(safe.pct)]).toEqual([250000, 83.33]); expect([free.target, n(free.pct)]).toEqual([30000000, 8.33]) })
  test('allocation counts everything once and shares add up to 100', () => { const { hs, slices } = parts(); expect(n(hs.reduce((s, h) => s + h.v, 0))).toBe(n(2500000 + 350000 + Number(assets[0].base_value))); expect(n(slices.reduce((s, x) => s + x.share, 0))).toBe(100); expect(slices.find(s => s.name === 'SACCO')!.v).toBe(775000) })
  test('returns can be worked out for the whole portfolio', () => { const p = portfolio(inv, boot); expect(p.missing).toEqual([]); expect(p.mwr).toBeGreaterThan(0); expect(p.twr!.yearly).toBeGreaterThan(0) })
  test('rent: nothing is behind, and the yield comes from the records', async () => { const p = (await u.read('list_properties'))[0], a = assets.find(x => x.id === p.asset_id), r = rental(p, a, today); expect([n(r.behind), n(r.yearly!.gross)]).toEqual([0, 144000]); expect(n(r.grossYield)).toBe(n(144000 / Number(a.value) * 100)); expect(p.tenants).toHaveLength(2) })
  test('ratios use the amounts they show', async () => {
    const { safe, free } = parts(), months = fullMonths(today, over.first_date, 3), from = months.at(-1)!, to = monthEnd(months[0]), rs = ratios({ today, months, period: await u.read('get_dashboard', from, to), cash: await u.read('get_cash_flow', from, to), overview: over, flows, debts, loans, investments: inv, safety: safe, freedom: free, mwr: 0.1 }), of = (k: string) => rs.find(r => r.key === k)!, v = (k: string, i: number) => Number(of(k).parts[i][1])
    expect(rs.map(r => r.key)).toHaveLength(12); expect(rs.every(r => r.value !== null)).toBe(true)
    expect(of('savings').value).toBeCloseTo((v('savings', 0) - v('savings', 1)) / v('savings', 0) * 100, 8); expect(of('debtAssets').value).toBeCloseTo(500000 / 4350000 * 100, 8); expect(of('debtIncome').value).toBeGreaterThan(0); expect(of('liquidity').value).toBeCloseTo(v('liquidity', 0) / v('liquidity', 1), 8)
    // cash flow is the real movement in the accounts, checked against their balances
    const a = await u.read('get_dashboard', to, to), b = await u.read('get_dashboard', shiftMonth(from, -1), monthEnd(shiftMonth(from, -1))), cash = (d: any) => d.positions.filter((p: any) => p.kind === 'cash').reduce((s: number, p: any) => s + Number(p.base), 0); expect(of('cash').value! * 3).toBeCloseTo(cash(a) - cash(b), 2)
  })
  test('insights and alerts come from the records', async () => {
    const { hs, slices, safe, free } = parts(), xs = insights({ today, first: over.first_date, dash, added: await u.read('get_added'), flows, loans, investments: inv, safety: safe, freedom: free, slices }), text = (k: string) => { const x = xs.find(y => y.key === k); return x && plainText(x.text, 'KES') }
    expect(text('net')).toBe('Your net worth went up by KES 185,000.00 this month.'); expect(text('late')).toBe('You are owed KES 50,000.00 that is overdue, by John Kamau.'); expect(text('largest')).toBe('Money Market Fund is your largest investment, 30.6% of your portfolio.'); expect(text('next')).toBe('You are KES 1,150,000.00 away from a net worth of KES 5M.')
    const txns = (await u.read('list_transactions', { from: '2026-11-27', limit: 1000 })).rows, run = (x: object) => alerts({ today, first: over.first_date, prefs: prefsOf({ lowBalance: 60000 }), plan: plan.allocation, accounts, assets, investments: inv, flows, txns, slices, holdings: hs, ...x }), keys = run({}).map(a => a.key.split(':')[0])
    expect(keys).toContain('low'); expect(keys).not.toContain('twice'); expect(run({ txns: [...txns, { ...txns.find((t: any) => t.type === 'expense'), id: 'copy' }] }).filter(a => a.key.startsWith('twice'))).toHaveLength(1)
    const f = flows.filter((x: any) => x.code === 'expense.food'); expect(run({ flows: [...flows, { ...f.at(-1), date: '2026-12-26', amount: '90000' }] }).some(a => a.key.startsWith('big'))).toBe(true); expect(run({ plan: { ...plan.allocation, maxShare: 20 } }).filter(a => a.key.startsWith('share')).length).toBeGreaterThan(0)
    expect(run({}).every(a => !/KES|\d{4,}/.test(a.title.replace(/\b20\d\d\b/g, '')))).toBe(true) // nothing private in a title
  })
  test('monthly review agrees with the ledger and downloads', async () => {
    const m = '2026-11-01', p = '2026-10-01', end = monthEnd(m), now = await u.read('get_dashboard', m, end), was = await u.read('get_dashboard', p, monthEnd(p)), change = await u.read('get_change', '2026-10-31', end), before = await u.read('get_change', '2026-09-30', '2026-10-31')
    const r = review({ today, month: m, first: over.first_date, now, was, change, before, flows, loans, debts, goals, goalPct: g => goalPlan(g, today).pct, events: [] }), f = (l: string) => r.figures.find(x => x.label === l)!
    expect(r.figures).toHaveLength(17); expect(n(f('Closing net worth').now)).toBe(n(now.net_worth)); expect(n(f('Opening net worth').now)).toBe(n(was.net_worth)); expect(n(f('Saved').now)).toBe(n(Number(f('Income').now) - Number(f('Spending').now))); expect(f('Spending').now!.eq(flows.filter((x: any) => monthOf(x.date) === m && ['spending', 'cost'].includes(x.flow)).reduce((s: number, x: any) => s + Number(x.amount), 0))).toBe(true)
    expect(r.overdue.map(x => plainText(x.text, 'KES'))).toEqual(['John Kamau owes you KES 50,000.00, 7 days overdue.']); expect(r.unfinished).toBe(false)
    const rep = reviewReport(r, 'KES', 'Wanjiru', today), csv = toCsv(rep); expect(rep.title).toBe('Monthly review November 2026'); expect(csv).toContain('Closing net worth'); expect(csv).toContain('John Kamau owes you KES 50'); expect(toSheet(rep).rows.length).toBeGreaterThan(25)
  })
})
test('an empty ledger gives "insufficient data", never a made-up number', async () => {
  const u = await newUser(await newDb()), boot = await u.read('get_bootstrap'), t = boot.today, dash = await u.read('get_dashboard', shiftMonth(t, -12), t), over = await u.read('get_overview'), plan = planning(boot.profile.planning), safe = safety(plan.emergency, { accounts: [], investments: [], flows: [], categories: boot.categories ?? [], today: t, first: null })
  const months = fullMonths(t, t, 3), rs = ratios({ today: t, months, period: dash, cash: null, overview: over, flows: [], debts: [], loans: [], investments: [], safety: safe, freedom: null, mwr: null }); expect(rs.every(r => r.value === null && r.why)).toBe(true)
  expect(insights({ today: t, first: null, dash, added: [], flows: [], loans: [], investments: [], safety: safe, freedom: null, slices: [] })).toEqual([]); expect(alerts({ today: t, first: null, prefs: prefsOf(null), plan: plan.allocation, accounts: [], assets: [], investments: [], flows: [], txns: [], slices: [], holdings: [] })).toEqual([])
}, 60000)
test('no emergency fund chosen reads as unknown, not zero months', () => {
  const cat = { id: 'c', code: 'expense.food', kind: 'expense', parent_id: null }, flow = (date: string) => ({ date, flow: 'spending', category_id: 'c', parent_id: null, amount: '1000' }), a = { accounts: [], investments: [], flows: [flow('2026-10-05'), flow('2026-11-05')], categories: [cat], today, first: '2026-10-01' } as any
  const s = safety({ ...planning(null).emergency, categories: ['c'] } as any, a); expect(s.essential).toBeGreaterThan(0); expect(s.months).toBeNull()
})
