import { beforeAll, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser } from './harness'
let db: PGlite, day = '2026-06-15'
beforeAll(async () => { db = await newDb(); await db.exec(`create table public.clock (d date); insert into public.clock values ('${day}'); grant select on public.clock to authenticated; create or replace function app.today() returns date language sql stable as $$ select d from public.clock $$`) }, 60000)
const at = async (d: string) => { await db.query('update public.clock set d = $1', [d]) }
type U = Awaited<ReturnType<typeof newUser>>
const n = Number, cat = async (u: U, code: string) => (await u.read('get_bootstrap')).categories.find((c: any) => c.code === code).id
const start = async () => { await at('2026-06-15'); const u = await newUser(db), bank = await u.bank('100000'); return { u, bank, food: await cat(u, 'expense.food'), rent: await cat(u, 'expense.rent'), salary: await cat(u, 'income.salary') } }
const spend = (u: U, account_id: string, category_id: string, amount: string, date: string) => u.post({ type: 'expense', account_id, category_id, amount, date })
const line = async (u: U, month: string, c: string) => (await u.read('get_budgets', month)).lines.find((l: any) => l.category_id === c)

describe('budgets', () => {
  test('counts spending and subcategories, but not transfers, investing, lending or loan principal', async () => {
    const { u, bank, food } = await start(), other = await u.bank('0'), { id: lunch } = await u.act('category.create', { class: 'expense', name: 'Lunch', parent_id: food })
    await u.act('budget.set', { category_id: food, amount: '10000' })
    await spend(u, bank, food, '4000', '2026-06-02'); await spend(u, bank, lunch, '3500', '2026-06-03')
    await u.post({ type: 'transfer', from_id: bank, to_id: other, amount: '5000', date: '2026-06-03' })
    const inv = await u.act('investment.create', { name: 'MMF', amount: '9000', account_id: bank, date: '2026-06-03' }); expect(inv.id).toBeTruthy()
    await u.act('loan.create', { person_name: 'Ann', amount: '2000', account_id: bank, source: 'account', date: '2026-06-03' })
    const debt = await u.act('debt.create', { lender: 'X', amount: '3000', account_id: bank, date: '2026-06-03' }); await u.post({ type: 'debt_repay', liability_id: debt.id, account_id: bank, principal: '3000', date: '2026-06-04' })
    const b = await u.read('get_budgets', '2026-06-01'); expect(n((await line(u, '2026-06-01', food)).spent)).toBe(7500)
    expect(b.categories.reduce((s: number, c: any) => s + n(c.spent), 0)).toBe(7500)
    await expect(u.act('budget.set', { category_id: await cat(u, 'income.salary'), amount: '1' })).rejects.toThrow(/expense category/)
  })
  test('unused money carries forward only when asked, and overspending does not', async () => {
    const { u, bank, food, rent } = await start()
    await u.act('budget.set', { category_id: food, amount: '1000', rollover: true, from: '2026-03-01' }); await u.act('budget.set', { category_id: rent, amount: '1000', from: '2026-03-01' })
    await spend(u, bank, food, '600', '2026-03-10'); await spend(u, bank, rent, '600', '2026-03-10'); await spend(u, bank, food, '2000', '2026-05-10')
    const got = []; for (const m of ['2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01']) got.push(n((await line(u, m, food)).available))
    expect(got).toEqual([1000, 1400, 2400, 1400]); expect(n((await line(u, '2026-04-01', rent)).available)).toBe(1000)
  })
  test('a change applies from its month on, earlier months keep theirs, and a stopped budget disappears', async () => {
    const { u, food } = await start()
    await u.act('budget.set', { category_id: food, amount: '1000', from: '2026-04-01' }); await u.act('budget.set', { category_id: food, amount: '1500' })
    expect([n((await line(u, '2026-05-01', food)).amount), n((await line(u, '2026-06-01', food)).amount)]).toEqual([1000, 1500])
    await u.act('budget.set', { category_id: food, amount: '0' }); expect([await line(u, '2026-06-01', food), n((await line(u, '2026-05-01', food)).amount)]).toEqual([undefined, 1000])
  })
})

describe('repeating items', () => {
  const rentItem = (bank: string, rent: string, x = {}) => ({ type: 'expense', title: 'Rent', payload: { account_id: bank, category_id: rent, amount: '20000' }, unit: 'month', every: 1, start_date: '2026-06-30', ...x })
  const sched = async (u: U, id: string) => (await u.read('list_schedules')).find((s: any) => s.id === id)
  test('month ends stay at the month end, nothing is recorded until confirmed, and a date cannot be recorded twice', async () => {
    const { u, bank, rent } = await start(), { id } = await u.act('schedule.create', rentItem(bank, rent, { start_date: '2026-08-31' }))
    expect((await u.read('get_schedule_dates', '2026-08-01', '2027-03-31')).map((x: any) => x.date)).toEqual(['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31'])
    await at('2026-09-30'); expect([(await sched(u, id)).due, await u.bal(bank)]).toEqual([['2026-08-31', '2026-09-30'], 100000])
    const pay = () => u.post({ type: 'expense', account_id: bank, category_id: rent, amount: '21000', date: '2026-09-01', schedule_id: id, schedule_due: '2026-08-31' })
    const t = await pay(); expect(await u.bal(bank)).toBe(79000); await expect(pay()).rejects.toThrow(/already been dealt with/); expect(await u.bal(bank)).toBe(79000)
    const e = await u.act('txn.edit', { id: t.transaction_id, txn: { type: 'expense', account_id: bank, category_id: rent, amount: '20000', date: '2026-09-01' } }); expect((await sched(u, id)).recent[0].transaction_id).toBe(e.transaction_id)
    await u.act('txn.void', { id: e.transaction_id }); expect((await sched(u, id)).due).toEqual(['2026-08-31', '2026-09-30'])
    await u.act('schedule.skip', { id, due: '2026-08-31' }); expect((await sched(u, id)).due).toEqual(['2026-09-30']); await u.act('schedule.undo', { id, due: '2026-08-31' }); expect((await sched(u, id)).due.length).toBe(2)
    await expect(u.act('schedule.skip', { id, due: '2026-09-12' })).rejects.toThrow(/not one of its dates/)
  })
  test('automatic items record each missed date once, on its own date, and reversing one does not bring it back', async () => {
    const { u, bank, rent } = await start(), { id } = await u.act('schedule.create', rentItem(bank, rent, { mode: 'auto' }))
    expect(await u.act('schedule.run', {})).toEqual({ recorded: 0, failed: 0 }); await at('2026-08-02')
    expect(await u.act('schedule.run', {})).toEqual({ recorded: 2, failed: 0 }); expect(await u.act('schedule.run', {})).toEqual({ recorded: 0, failed: 0 })
    const rows = (await u.read('list_transactions', { types: ['expense'] })).rows; expect([rows.map((r: any) => r.date), await u.bal(bank)]).toEqual([['2026-07-30', '2026-06-30'], 60000])
    await u.act('txn.void', { id: rows[0].id }); expect((await u.act('schedule.run', {})).recorded).toBe(0); expect(await u.bal(bank)).toBe(80000)
    await u.act('schedule.pause', { id }); await at('2026-10-05'); expect((await u.act('schedule.run', {})).recorded).toBe(0); await u.act('schedule.resume', { id }); expect((await sched(u, id)).due).toEqual([])
  })
  test('one failing item is reported and does not stop the others', async () => {
    const { u, bank, rent, food } = await start(), gone = (await u.act('account.create', { name: 'Old', opening_balance: '0', date: '2026-06-01' })).id
    const bad = await u.act('schedule.create', rentItem(gone, rent, { mode: 'auto', start_date: '2026-06-16' })), ok = await u.act('schedule.create', rentItem(bank, food, { mode: 'auto', start_date: '2026-06-16' }))
    await db.query('update ledger_accounts set deleted_at = now() where id = $1', [gone]); await at('2026-06-20')
    expect(await u.act('schedule.run', {})).toEqual({ recorded: 1, failed: 1 }); expect([(await sched(u, bad.id)).last_error, (await sched(u, ok.id)).due]).toEqual([expect.stringMatching(/not found/), []])
  })
  test('impossible items are refused, a transaction can repeat, and reminders never post', async () => {
    const { u, bank, rent } = await start()
    await expect(u.act('schedule.create', rentItem(bank, rent, { payload: { account_id: bank, amount: '5' } }))).rejects.toThrow(/category/); await expect(u.act('schedule.create', rentItem(bank, rent, { start_date: '2026-05-01' }))).rejects.toThrow(/today or a later/)
    await u.post({ type: 'expense', account_id: bank, category_id: rent, amount: '20000', date: '2026-05-31', repeat: 'month:1' })
    const [s] = await u.read('list_schedules'); expect([s.title, s.due, s.next, s.payload.repeat, await u.bal(bank)]).toEqual(['Rent and housing', [], '2026-06-30', undefined, 80000])
    const r = await u.act('schedule.create', { type: 'reminder', title: 'Renew insurance', unit: 'once', start_date: '2026-06-15' }); await u.act('schedule.done', { id: r.id, due: '2026-06-15' }); expect([(await sched(u, r.id)).due, await u.bal(bank)]).toEqual([[], 80000])
  })
})

describe('goals', () => {
  test('linking an investment does not add to net worth, and progress follows the records', async () => {
    const { u, bank } = await start(), inv = await u.act('investment.create', { name: 'MMF', amount: '30000', account_id: bank, date: '2026-06-01' }), before = await u.net()
    const { id } = await u.act('goal.create', { name: 'Land', kind: 'linked', target_amount: '120000', links: [inv.id], start_date: '2026-06-01' }), goal = async (g: string) => (await u.read('list_goals')).find((x: any) => x.id === g)
    expect([await u.net(), n((await goal(id)).current)]).toEqual([before, 30000]); await u.post({ type: 'contribution', investment_id: inv.id, account_id: bank, amount: '10000', date: '2026-06-10' }); expect(n((await goal(id)).current)).toBe(40000)
    await expect(u.act('goal.create', { name: 'Free', kind: 'debt_free' })).rejects.toThrow(/no debts/)
    const d = await u.act('debt.create', { lender: 'X', amount: '8000', account_id: bank, date: '2026-06-02' }), f = await u.act('goal.create', { name: 'Free', kind: 'debt_free' }); await u.post({ type: 'debt_repay', liability_id: d.id, account_id: bank, principal: '6000', date: '2026-06-12' })
    const g = await goal(f.id); expect([n(g.start_amount), n(g.current)]).toEqual([8000, 2000]); await expect(u.act('goal.create', { name: 'L', kind: 'linked', target_amount: '1', links: [] })).rejects.toThrow(/at least one/)
  })
})

describe('history', () => {
  test('the parts add up to the change exactly, across every kind of movement and an exchange rate', async () => {
    const { u, bank, food, salary } = await start(); await u.act('rate.set', { currency: 'USD', rate: '130', date: '2026-01-01' }); await u.act('account.create', { name: 'Dollars', currency: 'USD', opening_balance: '100', date: '2026-02-01' })
    await u.post({ type: 'income', account_id: bank, category_id: salary, amount: '50000', tax: '8000', date: '2026-04-01' }); await spend(u, bank, food, '7000', '2026-04-02')
    const inv = await u.act('investment.create', { name: 'MMF', amount: '20000', account_id: bank, date: '2026-04-03' }); await u.post({ type: 'earning', investment_id: inv.id, category: 'income.interest', amount: '500', date: '2026-04-10' }); await u.post({ type: 'valuation', subject_id: inv.id, value: '20300', date: '2026-04-20' })
    const car = await u.act('asset.create', { name: 'Car', amount: '30000', account_id: bank, date: '2026-04-04' }); await u.post({ type: 'valuation', subject_id: car.id, full_value: '28000', date: '2026-05-01' })
    const l = await u.act('loan.create', { person_name: 'A', amount: '1000', account_id: bank, source: 'account', date: '2026-04-05' }); await u.post({ type: 'loan_writeoff', loan_id: l.id, amount: '1000', date: '2026-05-02' }); await u.act('rate.set', { currency: 'USD', rate: '140', date: '2026-05-01' })
    const c = await u.read('get_change', '2026-03-31', '2026-06-15'), p = Object.fromEntries(Object.entries(c.parts).map(([k, v]) => [k, n(v)]))
    expect(p).toEqual({ earned: 50000, costs: -8000, spending: -7000, interest: 500, investment_values: -200, asset_values: -2000, losses: -1000, fx: 1000 }); expect(n(c.net_to) - n(c.net_from)).toBe(33300)
    // a later backdated entry corrects every closing after it
    const may = async () => n((await u.read('get_history', 'month')).rows.find((r: any) => r.date === '2026-05-31').net), was = await may(); await spend(u, bank, food, '1000', '2026-03-05'); expect(await may()).toBe(was - 1000)
    const f = await u.read('get_cash_flow', '2026-04-01', '2026-06-15'); expect(n(f.opening) + f.rows.reduce((s: number, r: any) => s + n(r.in) - n(r.out), 0) + n(f.fx)).toBe(n(f.closing)); expect(n((await u.read('get_tax', '2026-01-01', '2026-06-15'))[0].tax)).toBe(8000)
    await expect(u.act('history.add', { date: '2026-03-01', assets: '5' })).rejects.toThrow(/before your first record/); await u.act('history.add', { date: '2024-12-31', assets: '60000', debts: '10000' }); const h = await u.read('get_history', 'year'); expect([n(h.manual[0].net), await u.net()]).toEqual([50000, n(c.net_to) - 1000])
  })
  test('nobody can read or act on another person’s plans', async () => {
    const { u, bank, rent, food } = await start(), v = await newUser(db); await u.act('budget.set', { category_id: food, amount: '5' }); const s = await u.act('schedule.create', { type: 'expense', payload: { account_id: bank, category_id: rent, amount: '5' }, unit: 'week', start_date: '2026-06-20' }), g = await u.act('goal.create', { name: 'G', target_amount: '5' })
    for (const t of ['budgets', 'goals', 'schedules']) { expect((await v.sql(`select * from ${t}`)).length).toBe(0); await expect(u.sql(`delete from ${t}`)).rejects.toThrow(/permission denied/); await expect(v.sql(`select * from ${t}`, [], 'anon')).rejects.toThrow(/permission denied/) }
    await expect(v.act('schedule.delete', { id: s.id })).rejects.toThrow(/not found/); await expect(v.act('goal.delete', { id: g.id })).rejects.toThrow(/not found/); await expect(v.act('budget.set', { category_id: food, amount: '5' })).rejects.toThrow(/expense category/)
    await expect(v.act('schedule.create', { type: 'expense', payload: { account_id: bank, category_id: rent, amount: '5' }, unit: 'week', start_date: '2026-06-20' })).rejects.toThrow(/not found/)
  })
})
