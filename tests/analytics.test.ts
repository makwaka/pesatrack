import { beforeAll, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser } from './harness'
import { xirr } from '../src/lib/money'
import { allocate, freedom, holdings, monthlyFor, monthsTo, moneyWeighted, plain, planning, portfolio, project, rateOn, rental, safety, sameMoneyAt, timeWeighted } from '../src/lib/wealth'

const ev = (date: string, type: string, delta: number, value: number, flow = 0) => ({ id: date + type, type, date, delta: String(delta), value: String(value), capital: '0', contributed: '0', withdrawn: '0', earned: '0', growth: '0', flow: String(flow) })
const inv = (events: any[], x = {}): any => ({ id: 'i', name: 'Fund', currency: 'KES', events, value: events.at(-1)?.value ?? '0', closed_on: null, ...x })
const boot: any = { today: '2026-07-01', profile: { base_currency: 'KES' }, rates: [{ currency: 'USD', date: '2026-01-01', rate: '100' }, { currency: 'USD', date: '2026-04-01', rate: '130' }] }

describe('returns', () => {
  // up 10%, then 90,000 added, then up 5%: 1.10 x 1.05 = 15.5% however much was added
  const steps = [ev('2026-01-01', 'opening', 100000, 100000, -100000), ev('2026-04-01', 'valuation', 10000, 110000), ev('2026-04-01', 'contribution', 90000, 200000, -90000), ev('2026-07-01', 'valuation', 10000, 210000)]
  test('time-weighted ignores the size of what was added', () => { const r = timeWeighted(inv(steps), '2026-07-01')!; expect(r.total).toBeCloseTo(0.155, 10); expect(r.yearly).toBeNull(); expect(r.line.map(p => Math.round(p.index * 10) / 10)).toEqual([100, 110, 115.5]) })
  test('a full year is given as a yearly rate', () => { const r = timeWeighted(inv([ev('2024-01-01', 'opening', 100, 100, -100), ev('2025-12-31', 'valuation', 21, 121)]), '2025-12-31')!; expect(r.total).toBeCloseTo(0.21, 10); expect(r.yearly).toBeCloseTo(0.1, 6) })
  test('earnings paid out to an account count as return', () => expect(timeWeighted(inv([ev('2026-01-01', 'opening', 1000, 1000, -1000), ev('2026-03-31', 'earning', 0, 1000, 50)]), '2026-07-01')!.total).toBeCloseTo(0.05, 10))
  test('money moved mid-stretch is weighted by its days', () => { // 1,000 for all 100 days and 500 for the last 50, gaining 50: 50 / 1,250
    expect(timeWeighted(inv([ev('2026-01-01', 'opening', 1000, 1000, -1000), ev('2026-02-20', 'contribution', 500, 1500, -500), ev('2026-04-11', 'valuation', 50, 1550)]), '2026-04-11')!.total).toBeCloseTo(0.04, 10) })
  test('insufficient data: too new, never valued, or large amounts with no value for months', () => {
    expect(timeWeighted(inv([ev('2026-06-20', 'opening', 1, 1, -1), ev('2026-06-25', 'valuation', 1, 2)]), '2026-07-01')).toBeNull(); expect(timeWeighted(inv([ev('2026-01-01', 'opening', 1, 1, -1)]), '2026-07-01')).toBeNull(); expect(timeWeighted(inv([]), '2026-07-01')).toBeNull()
    expect(timeWeighted(inv([ev('2026-01-01', 'opening', 1000, 1000, -1000), ev('2026-03-01', 'contribution', 5000, 6000, -5000), ev('2026-06-30', 'valuation', 60, 6060)]), '2026-07-01')).toBeNull()
  })
  test('a closed investment stops on its closing day', () => { const r = timeWeighted(inv([ev('2025-01-01', 'opening', 100, 100, -100), ev('2025-07-01', 'inv_close', -100, 0, 110)], { closed_on: '2025-07-01', value: '0' }), '2026-07-01')!; expect(r.total).toBeCloseTo(0.1, 10) })
  test('money-weighted uses the real dates', () => { expect(moneyWeighted(inv([ev('2025-07-01', 'opening', 100, 100, -100), ev('2026-07-01', 'valuation', 12, 112)]), '2026-07-01')).toBeCloseTo(0.12, 6); expect(xirr([{ date: '2026-01-01', amount: -100 }, { date: '2026-01-10', amount: 120 }])).toBeNull() })
  test('portfolio: two holdings, and a missing exchange rate is not guessed', () => {
    const a = inv([ev('2026-01-01', 'opening', 100, 100, -100), ev('2026-04-01', 'valuation', 10, 110)]), b = inv([ev('2026-01-01', 'opening', 300, 300, -300), ev('2026-04-01', 'valuation', 0, 300)], { id: 'b', name: 'B' }), r = portfolio([a, b], boot)
    expect(r.twr!.total).toBeCloseTo(0.025, 10); expect(portfolio([a, { ...b, currency: 'EUR' }], boot)).toEqual({ mwr: null, twr: null, missing: ['B'] })
    expect([rateOn(boot, 'USD', '2026-03-31'), rateOn(boot, 'USD', '2026-05-01'), rateOn(boot, 'USD', '2025-01-01')]).toEqual([100, 130, null])
    // 10 dollars unchanged while the dollar rises 30%
    expect(portfolio([{ ...inv([ev('2026-01-01', 'opening', 10, 10, -10), ev('2026-04-01', 'valuation', 0, 10)]), currency: 'USD' }], boot).twr!.total).toBeCloseTo(0.3, 10)
  })
  test('the same money at a benchmark rate', () => expect(sameMoneyAt([{ date: '2025-07-01', amount: -1000 }, { date: '2026-07-01', amount: -500 }, { date: '2026-07-01', amount: 100 }], 10, '2026-07-01')).toBeCloseTo(1500, 6))
})

describe('projections', () => {
  const last = (x: object) => project({ ...plain, ...x }).pts.at(-1)!
  test('monthly compounding, yearly compounding and no growth', () => { expect(last({ start: 100000, rate: 12, years: 1 }).value).toBeCloseTo(112682.503, 2); expect(last({ start: 100000, rate: 12, compounding: 1, years: 1 }).value).toBeCloseTo(112000, 6); expect(last({ start: 5000, monthly: 1000, years: 2 }).value).toBe(29000) })
  test('monthly additions at 1% a month', () => { const p = last({ monthly: 10000, rate: 12, years: 1 }); expect(p.value).toBeCloseTo(126825.03, 2); expect(p.added).toBe(120000); expect(p.earned).toBeCloseTo(6825.03, 2) })
  test('additions that rise each year', () => expect(last({ monthly: 100, raise: 10, years: 3 }).added).toBeCloseTo(1200 + 1320 + 1452, 6))
  test('inflation, fees and tax', () => { expect(last({ start: 121, inflation: 10, years: 2 }).real).toBeCloseTo(100, 8); expect(last({ start: 1000, rate: 12, tax: 50, years: 1 }).value).toBeCloseTo(1000 * 1.005 ** 12, 6); expect(last({ start: 1000, rate: 12, fee: 12, years: 1 }).value).toBeCloseTo(1000, 6) })
  test('parts always add up to the total', () => { const p = project({ ...plain, start: 250000, monthly: 15000, raise: 5, rate: 11, fee: 1.5, tax: 15, withdraw: 9000, withdrawFrom: 4, once: 40000, years: 25 }); for (const x of p.pts) expect(x.start + x.added + x.earned - x.out).toBeCloseTo(x.value, 4) })
  test('withdrawals never go below zero, and say when the money runs out', () => { const p = project({ ...plain, start: 1000, withdraw: 300, years: 1 }); expect([p.empty, p.pts.at(-1)!.value, p.pts.at(-1)!.out]).toEqual([4, 0, 1000]) })
  test('losses are allowed', () => expect(last({ start: 1000, rate: -50, compounding: 1, years: 1 }).value).toBeCloseTo(500, 8))
  test('when a target is reached', () => { expect(monthsTo({ ...plain, monthly: 1000 }, 10000)).toBe(10); expect(monthsTo({ ...plain, start: 5 }, 5)).toBe(0); expect(monthsTo({ ...plain, start: 5 }, 6)).toBeNull() })
  test('what to add each month then lands on the target', () => {
    expect(monthlyFor({ ...plain, years: 1 }, 12000)).toBe(1000)
    const x = { ...plain, start: 200000, rate: 10, fee: 1, tax: 15, raise: 4, inflation: 6, years: 12 }, m = monthlyFor(x, 5e6)!, r = monthlyFor(x, 5e6, true)!; expect(last({ ...x, monthly: m }).value).toBeGreaterThanOrEqual(5e6); expect(last({ ...x, monthly: m - 1 }).value).toBeLessThan(5e6); expect(r).toBeGreaterThan(m)
    expect(monthlyFor({ ...plain, start: 100 }, 50)).toBe(0); expect(monthlyFor({ ...plain, years: 0 }, 50)).toBeNull()
  })
})
describe('independence, emergency fund and allocation', () => {
  const f = (s: object, a: object) => freedom({ ...planning({}).independence, ...s }, { today: '2026-07-01', expenses: null, invested: 0, adding: 0, passive: null, ...a })
  test('the brief’s example: 100,000 a month at 4% is 30,000,000', () => { const r = f({}, { expenses: 100000, invested: 2500000, passive: 28500 })!; expect([r.target, r.annual, r.left]).toEqual([30000000, 1200000, 27500000]); expect(r.pct).toBeCloseTo(8.333, 2); expect(r.coverage).toBeCloseTo(28.5, 8); expect(r.gap).toBe(71500) })
  test('no spending recorded and none entered is insufficient data', () => { expect(f({}, {})).toBeNull(); expect(f({ lifestyle: 50000 }, {})!.target).toBe(15000000); expect(f({ lifestyle: 1000, born: 1990, age: 50 }, {})!.yearsLeft).toBe(14) })
  const cats: any[] = [{ id: 'food', code: 'expense.food', parent_id: null }, { id: 'fun', code: 'expense.entertainment', parent_id: null }], flow = (date: string, category_id: string, amount: string, parent_id: string | null = null) => ({ date, category_id, amount, parent_id, flow: 'spending' })
  const acc = (id: string, category: string, v: string): any => ({ id, name: id, category, base_balance: v })
  const base: any = { accounts: [acc('safe', 'Emergency savings', '90000'), acc('bank', 'Bank current account', '5000')], investments: [], categories: cats, today: '2026-07-10', first: '2026-05-01', flows: [flow('2026-05-04', 'food', '20000'), flow('2026-06-04', 'snacks', '40000', 'food'), flow('2026-06-04', 'fun', '99999'), flow('2026-07-04', 'food', '77777')] }
  test('months covered use essential spending in full months only', () => { const s = safety(planning({}).emergency, base); expect([s.have, s.essential, s.over, s.months, s.target, s.pct]).toEqual([90000, 30000, 2, 3, 180000, 50]); expect(s.targets.map(t => t.left)).toEqual([0, 90000, 270000]) })
  test('chosen accounts and an own target', () => { const s = safety({ ids: ['bank'], categories: ['fun'], amount: 10000 }, base); expect([s.have, s.pct, s.essential]).toEqual([5000, 50, 49999.5]) })
  test('no expenses recorded', () => expect(safety(planning({}).emergency, { ...base, flows: [] })).toMatchObject({ have: 90000, essential: null, months: null, target: null, targets: [] }))
  const hs: any[] = [{ bucket: 'Bonds', v: 600 }, { bucket: 'Stocks', v: 300 }, { bucket: 'Cash', v: 100 }]
  test('allocation against targets, and after adding money', () => {
    const t = [{ name: 'Bonds', pct: 50 }, { name: 'Stocks', pct: 30 }, { name: 'Land', pct: 20 }], r = allocate(hs, t); expect(r.map(x => [x.name, x.share, x.target, x.diff])).toEqual([['Bonds', 60, 50, 100], ['Stocks', 30, 30, 0], ['Cash', 10, 0, 100], ['Land', 0, 20, -200]])
    expect(allocate(hs, t, { bucket: 'Land', v: 1000 }).find(x => x.name === 'Land')!.share).toBe(50); expect(allocate(hs, []).every(x => x.target === null)).toBe(true); expect(allocate([], t).every(x => x.share === 0)).toBe(true)
  })
  test('an odd or old save falls back to safe values', () => { const p = planning({ independence: { rate: 'x', withdrawal: 0 }, allocation: { targets: [{ name: 'A', pct: 500 }, null, { name: 'B', pct: 5 }], map: { a: 3 } }, benchmarks: 'no', ratios: { a: 'b', c: 4 } }); expect([p.independence.rate, p.independence.withdrawal, p.allocation.targets, p.allocation.map, p.benchmarks, p.ratios]).toEqual([10, 4, [{ name: 'B', pct: 5 }], {}, [], { c: 4 }]) })
  test('an asset is counted once, in the group you choose', () => { const a: any = { investments: [{ id: 'm', name: 'M', category: 'Money Market Fund', base_value: '5' }], accounts: [acc('bank', 'Bank', '7')], assets: [{ id: 'h', name: 'H', category: 'Land', base_value: '9' }, { id: 'c', name: 'C', category: 'Vehicle', base_value: '3' }] }, s = planning({ allocation: { map: { m: 'Safe' } } }).allocation; expect(holdings(s, a).map(h => [h.bucket, h.v])).toEqual([['Safe', 5], ['Real estate', 9], ['Cash reserves', 7]]); expect(holdings({ ...s, cash: false, property: false }, a)).toHaveLength(1) })
})

describe('saved choices and rental property', () => {
  let db: PGlite; beforeAll(async () => { db = await newDb(); await db.exec(`create or replace function app.today() returns date language sql stable as $$ select date '2026-07-10' $$`) }, 60000)
  test('settings and plans save, stay private and never touch the ledger', async () => {
    const u = await newUser(db), v = await newUser(db); await u.bank('1000')
    await u.act('plan.save', { section: 'independence', value: { rate: 9 } }); await u.act('plan.save', { section: 'emergency', value: { amount: 5 } }); await u.act('plan.save', { section: 'emergency', value: null })
    expect((await u.read('get_bootstrap')).profile.planning).toEqual({ independence: { rate: 9 } }); await expect(u.act('plan.save', { section: 'other', value: 1 })).rejects.toThrow('Unknown setting')
    const s = await u.act('scenario.save', { name: 'Steady', inputs: { monthly: 5 } }); await u.act('scenario.save', { id: s.id, name: 'Steady 2', inputs: { monthly: 6 } }); expect((await u.read('list_scenarios')).map((x: any) => [x.name, x.inputs.monthly])).toEqual([['Steady 2', 6]])
    expect(await v.read('list_scenarios')).toEqual([]); await expect(v.act('scenario.delete', { id: s.id })).rejects.toThrow('not found'); await expect(v.act('scenario.save', { id: s.id, name: 'x', inputs: {} })).rejects.toThrow('not found')
    await expect(u.sql(`insert into scenarios (user_id, name, inputs) values ('${u.uid}', 'x', '{}')`)).rejects.toThrow(/permission denied/); await expect(u.sql('select app.run($1, $2)', ['plan.save', '{}'])).rejects.toThrow(/permission denied/)
    expect(await u.net()).toBe(1000); const e = await u.read('export_all'); expect(e.version).toBe(5); expect(e.scenarios).toHaveLength(1); await u.act('scenario.delete', { id: s.id })
  }, 30000)
  test('rent due, rent behind, yields, and the loan is only counted once', async () => {
    const u = await newUser(db), v = await newUser(db), bank = await u.bank('0'), cats = (await u.read('get_bootstrap')).categories, cat = (c: string) => cats.find((x: any) => x.code === c).id
    const loan = (await u.act('debt.create', { lender: 'Bank', category: 'Mortgage', amount: '400000', source: 'opening', date: '2026-01-01', interest_type: 'none' })).id, home = (await u.act('asset.create', { name: 'Flats', category: 'Rental property', existing: true, full_value: '1000000', ownership: '100', purchase_price: '800000', date: '2026-01-01', liability_id: loan })).id
    const before = await u.net(); await u.act('property.save', { asset_id: home, units: '4', occupied: '3', monthly_rent: '10000', rent_day: '5', from: '2026-01-01' }); await u.act('property.save', { asset_id: home, units: '4', occupied: '4', monthly_rent: '12000', rent_day: '5', from: '2026-06-01' }); expect(await u.net()).toBe(before)
    for (const m of ['01', '02', '03', '04', '05', '06']) await u.post({ type: 'income', date: `2026-${m}-06`, account_id: bank, category_id: cat('income.rent'), amount: m === '06' ? '7000' : '10000', asset_id: home })
    await u.post({ type: 'expense', date: '2026-03-08', account_id: bank, category_id: cat('expense.property_repairs'), amount: '6000', asset_id: home }); await u.post({ type: 'debt_repay', date: '2026-04-08', liability_id: loan, account_id: bank, principal: '12000', interest: '3000' })
    const p = (await u.read('list_properties'))[0], a = (await u.read('list_assets'))[0], r = rental(p, a, '2026-07-10'), n = (x: any) => x === null ? null : Math.round(Number(x) * 100) / 100
    // due: 5 x 10,000 + 2 x 12,000 = 74,000. Received 57,000.
    expect([p.occupied, n(r.rent), n(r.collected), n(r.behind)]).toEqual([4, 12000, 0, 17000]); expect(n(rental(p, a, '2026-07-04').behind)).toBe(5000)
    expect([r.months, n(r.yearly!.gross), n(r.yearly!.costs), n(r.grossYield), n(r.netYield), n(r.onCost), n(r.cash)]).toEqual([6, 114000, 12000, 11.4, 10.2, 12.75, 6000]); expect([n(r.equity), n(r.growth)]).toEqual([1000000 - 388000, 200000]); expect(r.costNames.map(c => c.name)).toEqual(['Property repairs and maintenance'])
    const t = await u.act('tenant.save', { asset_id: home, name: 'Asha', rent: '3000', start_date: '2026-01-01' }); await u.act('tenant.save', { id: t.id, name: 'Asha', unit: 'A1' }); expect((await u.read('list_properties'))[0].tenants[0]).toMatchObject({ name: 'Asha', unit: 'A1', rent: null })
    await expect(u.act('property.save', { asset_id: home, units: '1', occupied: '3', monthly_rent: '1' })).rejects.toThrow('more occupied'); await expect(v.act('property.save', { asset_id: home, units: '1', occupied: '1', monthly_rent: '1' })).rejects.toThrow('one of your assets'); await expect(v.act('tenant.delete', { id: t.id })).rejects.toThrow('not found'); expect(await v.read('list_properties')).toEqual([])
    await u.act('property.remove', { asset_id: home }); expect(await u.read('list_properties')).toEqual([]); expect(await u.read('list_assets')).toHaveLength(1)
  }, 30000)
})
