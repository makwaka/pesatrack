import { beforeAll, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { newDb, newUser } from './harness'
let db: PGlite
beforeAll(async () => { db = await newDb() }, 60000)
const D = '2026-01-10', earn = { type: 'earning', category: 'income.interest', destination: 'retained' }
type U = Awaited<ReturnType<typeof newUser>>
const fund = async (u: U, amount: string, account_id?: string) => (await u.act('investment.create', { name: 'Fund', amount, account_id, date: '2026-01-02' })).id as string
const lend = async (u: U, p: object) => (await u.act('loan.create', { person_name: 'John', amount: '1000', date: D, ...p })).id as string

describe('security', () => {
  test('one user cannot see or touch another', async () => {
    const a = await newUser(db), b = await newUser(db); const bank = await a.bank('5000'); const inv = await fund(a, '100', bank)
    const loan = await lend(a, { account_id: bank }); const bBank = await b.bank('10')
    const txn = (await a.read('list_transactions')).rows[0].id
    expect(await b.read('get_investment', inv)).toBeNull(); expect(await b.read('get_loan', loan)).toBeNull(); expect(await b.read('get_transaction', txn)).toBeNull()
    expect((await b.read('list_transactions', { account_id: bank })).total).toBe(0)
    for (const t of ['transactions', 'ledger_entries', 'live_entries', 'loans', 'people', 'audit_log', 'investments', 'accounts'])
      expect([t, (await b.sql(`select count(*)::int n from ${t} where user_id = $1`, [a.uid]))[0].n]).toEqual([t, 0])
    await expect(b.post({ type: 'transfer', from_id: bank, to_id: bBank, amount: '1', date: D })).rejects.toThrow(/not found/)
    await expect(b.post({ type: 'contribution', investment_id: inv, account_id: bBank, amount: '1', date: D })).rejects.toThrow(/not found/)
    await expect(b.act('txn.void', { id: txn })).rejects.toThrow(/not found/)
    await expect(b.act('txn.edit', { id: txn, txn: {} })).rejects.toThrow(/not found/)
    await expect(b.act('loan.extend', { id: loan, promised_date: '2027-01-01', date: D })).rejects.toThrow(/not found/)
    await expect(b.act('record.archive', { id: bank })).rejects.toThrow(/not found/)
    const pid = (await a.read('list_people'))[0].id
    await expect(b.act('person.update', { id: pid, name: 'x' })).rejects.toThrow(/not found/)
    await expect(b.act('loan.create', { person_id: pid, amount: '1', date: D })).rejects.toThrow(/not found/)
  })
  test('no direct writes, no anonymous access, no internal functions', async () => {
    const a = await newUser(db); await a.bank('1')
    for (const q of ['update ledger_entries set amount = 1', 'delete from transactions', `insert into profiles(user_id) values (gen_random_uuid())`, 'truncate transactions',
      `select app.void(gen_random_uuid(), 'x')`, `select app.post('{}')`, `select app.run('x','{}')`]) await expect(a.sql(q), q).rejects.toThrow(/permission denied/)
    for (const q of ['select * from transactions', 'select public.get_overview()', `select public.execute_action('x','{}',true)`, 'select * from live_entries']) await expect(a.sql(q, [], 'anon'), q).rejects.toThrow(/permission denied/)
  })
  test('the database itself refuses an unbalanced transaction', async () => {
    const a = await newUser(db); const bank = await a.bank('100')
    await expect(db.query('update ledger_entries set base_amount = base_amount + 1 where ledger_account_id = $1', [bank])).rejects.toThrow(/Unbalanced/)
  })
})

describe('history', () => {
  test('the same submission twice posts once', async () => {
    const u = await newUser(db); const bank = await u.bank('100'); const id = randomUUID(), p = { type: 'deposit', account_id: bank, amount: '50', date: D }
    const x = await u.act('txn.post', p, id), y = await u.act('txn.post', p, id)
    expect([y.transaction_id === x.transaction_id, y.duplicate, await u.bal(bank)]).toEqual([true, true, 150])
  })
  test('preview matches the save exactly and leaves nothing behind', async () => {
    const u = await newUser(db); const bank = await u.bank('1000'); const inv = await fund(u, '500', bank)
    const p = { type: 'contribution', investment_id: inv, account_id: bank, amount: '200', fee: '10', date: D }
    const n = (await u.read('list_transactions')).total, pv = await u.preview('txn.post', p)
    expect((await u.read('list_transactions')).total).toBe(n)
    await u.post(p)
    const after = Object.fromEntries(pv.changes.map((c: any) => [c.id, Number(c.after)]))
    expect([after[bank], after[inv], Number(pv.net_after), Number(pv.net_before)]).toEqual([await u.bal(bank), Number((await u.inv(inv)).value), await u.net(), 1000])
  })
  test('backdated edit recalculates later valuations, reconciliations and past net worth', async () => {
    const u = await newUser(db); const bank = await u.bank('10000'); const inv = await fund(u, '1000', bank)
    const c = await u.post({ type: 'contribution', investment_id: inv, account_id: bank, amount: '100', date: '2026-02-01' })
    await u.post({ type: 'valuation', subject_id: inv, value: '1200', date: '2026-03-01' })
    await u.post({ type: 'reconcile', subject_id: bank, stated_balance: '8950', reason: 'Counted', date: '2026-03-01' })
    expect(Number((await u.inv(inv)).growth)).toBe(100)
    const e = await u.act('txn.edit', { id: c.transaction_id, txn: { type: 'contribution', investment_id: inv, account_id: bank, amount: '150', date: '2026-02-01' }, reason: 'Typo' })
    const i = await u.inv(inv)
    expect([Number(i.value), Number(i.growth), Number(i.contributed), await u.bal(bank)]).toEqual([1200, 50, 1150, 8950])
    expect(Number((await u.read('net_worth_series', '2026-02-02', '2026-02-02'))[0].investments)).toBe(1150)
    const t = await u.read('get_transaction', e.transaction_id)
    expect([t.earlier.length, t.earlier[0].payload.amount, t.earlier[0].reason]).toEqual([1, '100', 'Typo'])
    // moving it after the valuation must also refresh what lies between the two dates
    await u.act('txn.edit', { id: e.transaction_id, txn: { type: 'contribution', investment_id: inv, account_id: bank, amount: '150', date: '2026-04-01' } })
    const j = await u.inv(inv); expect([Number(j.value), Number(j.growth)]).toEqual([1350, 200])
  })
  test('a reversal that would leave history impossible is refused and changes nothing', async () => {
    const u = await newUser(db); const inv = await fund(u, '1000')
    const first = (await u.inv(inv)).events[0].id
    await u.post({ type: 'inv_withdraw', investment_id: inv, amount: '800', date: '2026-02-01' })
    await expect(u.act('txn.void', { id: first })).rejects.toThrow(/more out of Fund/)
    expect(Number((await u.inv(inv)).value)).toBe(200)
  })
  test('random activity always balances, and reversing it all returns to the start', async () => {
    const u = await newUser(db); const bank = await u.bank('100000'); const cash = await u.bank('5000', { name: 'Cash' }); const inv = await fund(u, '1000', bank); const loan = await lend(u, { account_id: bank })
    const food = (await u.read('get_bootstrap')).categories.find((c: any) => c.code === 'expense.food').id
    let s = 7; const rnd = (n: number) => (s = (s * 1103515245 + 12345) % 2147483648) % n
    const start = [await u.net(), await u.bal(bank), await u.bal(cash), Number((await u.inv(inv)).value)]; const ids: string[] = []; let refused = 0
    for (let k = 0; k < 90; k++) {
      const amount = (rnd(90000) / 100 + 0.01).toFixed(2), date = `2026-0${1 + rnd(9)}-${11 + rnd(17)}`
      const p = [{ type: 'transfer', from_id: bank, to_id: cash, amount, fee: '1.15' }, { type: 'contribution', investment_id: inv, account_id: bank, amount }, { ...earn, investment_id: inv, amount, tax: '0.01' },
        { type: 'valuation', subject_id: inv, value: amount }, { type: 'inv_withdraw', investment_id: inv, account_id: cash, amount }, { type: 'expense', account_id: cash, category_id: food, amount },
        { type: 'loan_repay', loan_id: loan, account_id: bank, principal: amount, interest: '3.33' }, { type: 'reconcile', subject_id: cash, stated_balance: amount, reason: 'x' }][rnd(8)]
      try { ids.push((await u.post({ ...p, date })).transaction_id) } catch (e: any) { if (!/more/.test(e.message)) throw e; refused++ }
    }
    const [b] = await u.sql('select count(*)::int n from (select 1 from live_entries group by transaction_id having sum(base_amount) <> 0) x'); expect(b.n).toBe(0)
    const o = await u.read('get_overview'); const [pl] = await u.sql(`select -sum(base_amount) s from live_entries e join ledger_accounts a on a.id = e.ledger_account_id where a.class in ('income','expense','equity')`)
    expect(Number(pl.s)).toBeCloseTo(Number(o.net_worth), 4); expect(ids.length).toBeGreaterThan(40)
    let left = ids.reverse()
    while (left.length) { const next: string[] = []; for (const id of left) try { await u.act('txn.void', { id }) } catch { next.push(id) } ; expect(next.length).toBeLessThan(left.length); left = next }
    expect([await u.net(), await u.bal(bank), await u.bal(cash), Number((await u.inv(inv)).value)]).toEqual(start)
  }, 60000)
})

describe('lending', () => {
  const today = async (u: U, plus: number) => { const d = new Date((await u.read('get_bootstrap')).today + 'T00:00Z'); d.setUTCDate(d.getUTCDate() + plus); return d.toISOString().slice(0, 10) }
  test('several loans to one person, and each status', async () => {
    const u = await newUser(db); const bank = await u.bank('100000')
    const a = await lend(u, { account_id: bank }), pid = (await u.loan(a)).person_id
    const mk = async (d: number) => { const p = await today(u, d); return (await u.act('loan.create', { person_id: pid, amount: '1000', account_id: bank, date: D, promised_date: p })).id }
    const late = await mk(-5), soon = await mk(3), later = await mk(60)
    await u.post({ type: 'loan_repay', loan_id: late, account_id: bank, principal: '100', date: '2026-02-01' })
    expect((await u.read('list_people')).length).toBe(1); expect((await u.read('list_loans')).length).toBe(4)
    expect([(await u.loan(a)).badges, (await u.loan(late)).badges, (await u.loan(soon)).badges, (await u.loan(later)).badges]).toEqual([['no_date'], ['partial', 'overdue'], ['due_soon'], ['active']])
    expect((await u.loan(late)).days).toBe(-5)
  })
  test('extensions keep every earlier promise', async () => {
    const u = await newUser(db); const id = await lend(u, { promised_date: '2026-02-01' })
    await u.act('loan.extend', { id, promised_date: '2026-03-01', date: '2026-02-01', reason: 'Salary late' }); await u.act('loan.extend', { id, promised_date: '2027-06-01', date: '2026-03-01' })
    const l = await u.loan(id); expect([l.original_due, l.due, l.extensions, l.promises.map((p: any) => p.promised_date)]).toEqual(['2026-02-01', '2027-06-01', 2, ['2026-02-01', '2026-03-01', '2027-06-01']])
  })
  test('unpaid interest keeps a loan open until paid or waived; excess must be classified', async () => {
    const u = await newUser(db); const bank = await u.bank('1000'); const id = await lend(u, { account_id: bank, interest_type: 'percent_flat', interest_value: '10' })
    expect([Number((await u.loan(id)).total_due), await u.net()]).toEqual([1100, 1000])
    await expect(u.post({ type: 'loan_repay', loan_id: id, account_id: bank, principal: '1001', date: '2026-02-01' })).rejects.toThrow(/more than John owed/)
    await expect(u.post({ type: 'loan_repay', loan_id: id, account_id: bank, principal: '1000', excess: '5', date: '2026-02-01' })).rejects.toThrow(/extra money/)
    await u.post({ type: 'loan_repay', loan_id: id, account_id: bank, principal: '1000', interest: '40', date: '2026-02-01' })
    expect([(await u.loan(id)).state, Number((await u.loan(id)).total_due)]).toEqual(['open', 60])
    await u.post({ type: 'loan_waive', loan_id: id, amount: '60', date: '2026-02-02' })
    expect([(await u.loan(id)).state, await u.net()]).toEqual(['repaid', 1040])
  })
  test('yearly interest accrues on what is still owed, day by day', async () => {
    const u = await newUser(db); const id = await lend(u, { amount: '36500', interest_type: 'percent_year', interest_value: '10', date: await today(u, -100) })
    await u.post({ type: 'loan_repay', loan_id: id, principal: '18250', date: await today(u, -50) })
    expect(Number((await u.loan(id)).interest_accrued)).toBe(750) // 50 days x 10 + 50 days x 5
  })
})

describe('investments, currency and accounts', () => {
  test('earnings paid out, reinvested, with tax; fees; units; close', async () => {
    const u = await newUser(db); const bank = await u.bank('10000')
    const { id } = await u.act('investment.create', { name: 'Shares', amount: '1000', units: '100', account_id: bank, date: '2026-01-02' })
    await u.post({ type: 'earning', investment_id: id, category: 'income.dividend', amount: '100', tax: '5', destination: 'account', account_id: bank, date: D })
    let i = await u.inv(id); expect([Number(i.value), Number(i.dividends), Number(i.taxes), Number(i.earnings), await u.bal(bank)]).toEqual([1000, 100, 5, 95, 9095])
    await u.post({ type: 'earning', investment_id: id, category: 'income.dividend', amount: '100', tax: '5', destination: 'reinvested', units: '9.5', date: D })
    await u.post({ type: 'inv_fee', investment_id: id, amount: '15', date: D })
    i = await u.inv(id); expect([Number(i.value), Number(i.contributed), Number(i.units), Number(i.earnings), await u.net()]).toEqual([1080, 1000, 109.5, 175, 10175])
    const c = await u.act('txn.post', { type: 'inv_close', subject_id: id, proceeds: '1200', fee: '10', account_id: bank, date: '2026-06-01' })
    i = await u.inv(id); expect([Number(i.value), Number(i.units), Number(i.earnings), i.closed_on, await u.net()]).toEqual([0, 0, 285, '2026-06-01', 10285])
    await expect(u.post({ type: 'contribution', investment_id: id, account_id: bank, amount: '1', date: '2026-07-01' })).rejects.toThrow(/was closed/)
    await u.act('txn.void', { id: c.transaction_id }); expect(Number((await u.inv(id)).value)).toBe(1080)
  })
  test('an existing investment is not this period\'s income', async () => {
    const u = await newUser(db); const { id } = await u.act('investment.create', { name: 'Old', existing: true, value: '130', capital: '100', date: D })
    const i = await u.inv(id); expect([Number(i.contributed), Number(i.opening_earnings), Number(i.earnings), Number((await u.read('get_overview')).income)]).toEqual([100, 30, 30, 0])
  })
  test('foreign currency needs a real rate; movement is an exchange gain', async () => {
    const u = await newUser(db); const bank = await u.bank('100000')
    await expect(u.bank('100', { name: 'USD', currency: 'USD' })).rejects.toThrow(/USD exchange rate/)
    await u.act('rate.set', { currency: 'USD', rate: '130', date: '2026-01-01' }); const usd = await u.bank('0', { name: 'USD', currency: 'USD' })
    await expect(u.post({ type: 'transfer', from_id: bank, to_id: usd, amount: '13100', date: D })).rejects.toThrow(/to amount/)
    await u.post({ type: 'transfer', from_id: bank, to_id: usd, amount: '13100', to_amount: '100', date: D })
    expect([await u.bal(usd), await u.net()]).toEqual([100, 99900])
    await u.act('rate.set', { currency: 'USD', rate: '140', date: '2026-03-01' }); expect(await u.net()).toBe(100900)
    expect(Number((await u.read('net_worth_series', '2026-02-01', '2026-02-01'))[0].net)).toBe(99900)
  })
  test('transfers and fees; exact decimals; reconciliation needs a reason; negative net worth', async () => {
    const u = await newUser(db); const a = await u.bank('0.1'), b = await u.bank('0.2', { name: 'B' })
    await u.post({ type: 'transfer', from_id: b, to_id: a, amount: '0.2', date: D }); expect(await u.bal(a)).toBe(0.3)
    await expect(u.post({ type: 'reconcile', subject_id: a, stated_balance: '5', date: D })).rejects.toThrow(/reason/)
    await u.act('debt.create', { lender: 'X', amount: '1000', date: D }); expect(await u.net()).toBe(-999.7)
  })
  test('bad input is refused in plain words', async () => {
    const u = await newUser(db); const a = await u.bank('10'); const p = { type: 'deposit', account_id: a, date: D }
    for (const [x, m] of [[{ amount: '' }, /Enter the amount/], [{ amount: '-1' }, /negative/], [{ amount: 'NaN' }, /valid number/], [{ amount: '1e5' }, /valid number/], [{ amount: '1.00001' }, /decimal/], [{ amount: '1', date: '2099-01-01' }, /future/], [{ amount: '1', date: 'x' }, /valid date/]] as const)
      await expect(u.post({ ...p, ...x })).rejects.toThrow(m)
  })
  test('archive keeps value in net worth; delete is refused while there is history', async () => {
    const u = await newUser(db); const inv = await fund(u, '500')
    await u.act('record.archive', { id: inv }); expect([(await u.inv(inv)).archived, await u.net()]).toEqual([true, 500])
    await expect(u.act('record.delete', { id: inv })).rejects.toThrow(/cannot be deleted/)
  })
  test('search treats % literally, and running balances follow dates', async () => {
    const u = await newUser(db); const a = await u.bank('100'); await u.post({ type: 'deposit', account_id: a, amount: '20', description: '50% off', date: D }); await u.post({ type: 'withdrawal', account_id: a, amount: '5', date: '2026-01-05' })
    expect((await u.read('list_transactions', { search: '%' })).total).toBe(1)
    expect((await u.read('list_transactions', { account_id: a })).rows.map((r: any) => Number(r.balance))).toEqual([115, 95, 100])
  })
})
