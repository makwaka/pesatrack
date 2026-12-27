import { beforeAll, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser } from './harness'
let db: PGlite
beforeAll(async () => { db = await newDb() }, 60000)
type U = Awaited<ReturnType<typeof newUser>>
const D = '2026-01-10', asset = async (u: U, id: string) => (await u.read('list_assets')).find((a: any) => a.id === id), debt = (u: U, id: string) => u.read('get_debt', id)

describe('debts', () => {
  test('borrow, repay in parts, charge interest and a penalty, settle', async () => {
    const u = await newUser(db); const bank = await u.bank('100000')
    const { id } = await u.act('debt.create', { lender: 'KCB', category: 'Bank loan', amount: '50000', account_id: bank, date: D, interest_type: 'fixed', interest_value: '3000', frequency: 'monthly', installment: '5000', first_payment: '2026-02-10' })
    let d = await debt(u, id); expect([d.state, Number(d.owed), Number(d.interest_due), await u.net()]).toEqual(['open', 50000, 3000, 100000])
    await u.post({ type: 'debt_repay', liability_id: id, account_id: bank, principal: '49000', interest: '3000', charges: '50', date: '2026-03-01' })
    await u.post({ type: 'debt_charge', liability_id: id, amount: '500', charge: 'penalty', date: '2026-03-05' })
    d = await debt(u, id); expect([Number(d.owed), Number(d.interest_paid), Number(d.fees_paid), Number(d.interest_due), await u.net()]).toEqual([1500, 3000, 550, 0, 96450])
    await expect(u.post({ type: 'debt_repay', liability_id: id, account_id: bank, principal: '1501', date: '2026-03-06' })).rejects.toThrow(/more than you owed/)
    await u.post({ type: 'debt_repay', liability_id: id, account_id: bank, principal: '1500', date: '2026-03-06' })
    d = await debt(u, id); expect([d.state, d.settled_on]).toEqual(['repaid', '2026-03-06'])
  })
  test('extensions keep earlier dates; instalments need their details; existing debts are not new cash', async () => {
    const u = await newUser(db)
    await expect(u.act('debt.create', { lender: 'X', amount: '1', date: D, frequency: 'monthly' })).rejects.toThrow(/instalment/)
    const { id } = await u.act('debt.create', { lender: 'Ann', amount: '900', source: 'opening', date: D, promised_date: '2026-02-01' })
    await u.act('debt.extend', { id, promised_date: '2026-06-01', date: '2026-02-01', reason: 'x' })
    const d = await debt(u, id); expect([d.original_due, d.due, d.extensions, await u.net()]).toEqual(['2026-02-01', '2026-06-01', 1, -900])
  })
})

describe('assets', () => {
  test('buying with tracked money leaves net worth alone; revaluing changes it; selling books the difference', async () => {
    const u = await newUser(db); const bank = await u.bank('1000000')
    const { id } = await u.act('asset.create', { name: 'Car', category: 'Vehicle', amount: '600000', account_id: bank, date: D })
    expect([await u.bal(bank), Number((await asset(u, id)).value), await u.net()]).toEqual([400000, 600000, 1000000])
    await u.post({ type: 'valuation', subject_id: id, full_value: '540000', date: '2026-06-01' }); expect(await u.net()).toBe(940000)
    const s = await u.post({ type: 'asset_sell', subject_id: id, proceeds: '550000', costs: '2000', account_id: bank, date: '2026-07-01' })
    let a = await asset(u, id); expect([Number(a.value), a.sold_on, Number(a.gain), await u.bal(bank), await u.net()]).toEqual([0, '2026-07-01', -52000, 948000, 948000])
    await expect(u.post({ type: 'valuation', subject_id: id, full_value: '1', date: '2026-08-01' })).rejects.toThrow(/was sold/)
    await u.act('txn.void', { id: s.transaction_id }); a = await asset(u, id); expect([Number(a.value), a.sold_on, await u.net()]).toEqual([540000, null, 940000])
    await u.post({ type: 'asset_sell', subject_id: id, proceeds: '0', date: '2026-07-02' }); expect(await u.net()).toBe(400000)
  })
  test('only your share of a jointly owned asset counts', async () => {
    const u = await newUser(db); const { id } = await u.act('asset.create', { name: 'Plot', existing: true, full_value: '3000000', ownership: '33.33', date: D })
    expect([Number((await asset(u, id)).value), await u.net()]).toEqual([999900, 999900])
    await u.post({ type: 'valuation', subject_id: id, full_value: '3000000', ownership: '50', date: '2026-02-01' }); const a = await asset(u, id)
    expect([Number(a.value), Number(a.full_value), Number(a.ownership)]).toEqual([1500000, 3000000, 50])
    await expect(u.post({ type: 'valuation', subject_id: id, full_value: '1', ownership: '101', date: '2026-02-01' })).rejects.toThrow(/share/)
  })
  test('a purchase added before a valuation, or moved past it, recalculates the gain', async () => {
    const u = await newUser(db); const bank = await u.bank('1000'); const { id } = await u.act('asset.create', { name: 'Shed', amount: '100', account_id: bank, date: D })
    await u.post({ type: 'valuation', subject_id: id, full_value: '150', date: '2026-03-01' })
    const b = await u.post({ type: 'asset_buy', subject_id: id, amount: '30', account_id: bank, date: '2026-02-01' })
    let a = await asset(u, id); expect([Number(a.value), Number(a.gain)]).toEqual([150, 20])
    await u.act('txn.edit', { id: b.transaction_id, txn: { type: 'asset_buy', subject_id: id, amount: '30', account_id: bank, date: '2026-04-01' } })
    a = await asset(u, id); expect([Number(a.value), Number(a.gain), await u.net()]).toEqual([180, 50, 1050])
  })
  test('income and upkeep linked to an asset are totalled for it and counted once', async () => {
    const u = await newUser(db); const bank = await u.bank('1000'); const { id } = await u.act('asset.create', { name: 'House', existing: true, full_value: '5000', date: D })
    const c = (await u.read('get_bootstrap')).categories, k = (x: string) => c.find((y: any) => y.code === x).id
    await u.post({ type: 'income', account_id: bank, category_id: k('income.rent'), amount: '300', tax: '30', asset_id: id, date: D }); await u.post({ type: 'expense', account_id: bank, category_id: k('expense.other'), amount: '40', asset_id: id, date: D })
    const a = await asset(u, id); expect([Number(a.income), Number(a.costs), await u.net()]).toEqual([270, 40, 6230])
    const o = await newUser(db); const ob = await o.bank('9')
    await expect(o.post({ type: 'expense', account_id: ob, category_id: (await o.read('get_bootstrap')).categories.find((y: any) => y.code === 'expense.other').id, amount: '1', asset_id: id, date: D })).rejects.toThrow(/not found/)
  })
  test('another user cannot reach them', async () => {
    const a = await newUser(db), b = await newUser(db); await b.bank('1')
    const { id } = await a.act('asset.create', { name: 'Plot', existing: true, full_value: '10', date: D }), { id: did } = await a.act('debt.create', { lender: 'Z', amount: '5', date: D, promised_date: '2026-02-01' })
    expect([await b.read('list_assets'), await b.read('list_debts'), await b.read('get_debt', did)]).toEqual([[], [], null])
    for (const t of ['assets', 'debt_promises', 'liabilities']) expect((await b.sql(`select count(*)::int n from ${t}`))[0].n).toBe(0)
    for (const [k, p] of [['txn.post', { type: 'valuation', subject_id: id, full_value: '1', date: D }], ['txn.post', { type: 'asset_sell', subject_id: id, proceeds: '1', date: D }], ['asset.update', { id, name: 'x' }], ['debt.extend', { id: did, promised_date: '2027-01-01', date: D }], ['debt.update', { id: did, lender: 'x' }], ['asset.create', { name: 'q', existing: true, full_value: '1', liability_id: did, date: D }]] as const)
      await expect(b.act(k, p), k).rejects.toThrow(/not found/)
    await b.act('debt.order', { ids: [did] }); expect((await debt(a, did)).priority).toBeNull()
    for (const q of [`select app.post_core('{}')`, `select app.run_core('x','{}')`, `select app.post_asset('{}',null,null)`, 'delete from assets']) await expect(a.sql(q), q).rejects.toThrow(/permission denied/)
    await expect(a.sql('select public.get_dashboard(current_date, current_date)', [], 'anon')).rejects.toThrow(/permission denied/)
  })
})
test('dashboard figures: months, peak, milestones and typical month', async () => {
  const u = await newUser(db); const bank = await u.bank('90000', { date: '2026-01-05' }); const c = (await u.read('get_bootstrap')).categories, k = (x: string) => c.find((y: any) => y.code === x).id
  await u.post({ type: 'income', account_id: bank, category_id: k('income.salary'), amount: '20000', date: '2026-02-01' }); await u.post({ type: 'expense', account_id: bank, category_id: k('expense.food'), amount: '15000', date: '2026-02-20' })
  const d = await u.read('get_dashboard', '2026-01-01', '2026-12-31')
  expect([d.peak, d.milestones]).toEqual([{ date: '2026-02-01', value: '110000.0000' }, [{ value: '100000', date: '2026-02-01' }]])
  const feb = d.months.find((m: any) => m.date === '2026-02-01'); expect([Number(feb.income), Number(feb.expenses), Number(d.net_worth)]).toEqual([20000, 15000, 95000])
  const past = await u.read('get_dashboard', '2026-01-01', '2026-02-10'); expect(Number(past.net_worth)).toBe(110000)
})
