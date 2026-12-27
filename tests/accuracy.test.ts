import { beforeAll, describe, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser } from './harness'
let db: PGlite
beforeAll(async () => { db = await newDb() }, 60000)
const D = '2026-01-10'

describe('Required accuracy tests from the brief', () => {
  test('1–3: contribution, additional contribution, retained interest; 12: reversal', async () => {
    const u = await newUser(db); const bank = await u.bank('200000')
    const { id: mmf } = await u.act('investment.create', { name: 'MMF', category: 'MMF', amount: '100000', account_id: bank, date: D })
    expect([await u.bal(bank), Number((await u.inv(mmf)).value), await u.net()]).toEqual([100000, 100000, 200000])
    const add = await u.post({ type: 'contribution', investment_id: mmf, account_id: bank, amount: '30000', date: '2026-02-10' })
    let i = await u.inv(mmf)
    expect([await u.bal(bank), Number(i.value), Number(i.contributed), Number(i.initial), Number(i.additional), await u.net()]).toEqual([70000, 130000, 130000, 100000, 30000, 200000])
    await u.post({ type: 'earning', investment_id: mmf, category: 'income.interest', amount: '5000', destination: 'retained', date: '2026-03-10' })
    i = await u.inv(mmf)
    expect([Number(i.value), Number(i.contributed), Number(i.earnings), await u.net()]).toEqual([135000, 130000, 5000, 205000])
    // Test 12
    await u.act('txn.void', { id: add.transaction_id })
    i = await u.inv(mmf)
    expect([await u.bal(bank), Number(i.value), Number(i.contributed), await u.net()]).toEqual([100000, 105000, 100000, 205000])
    const s = await u.read('net_worth_series', '2026-02-10', '2026-02-11')
    expect([Number(s[0].cash), Number(s[0].investments), Number(s[0].net)]).toEqual([100000, 100000, 200000])
  })
  test('4–6: lending, partial repayment, full repayment with interest', async () => {
    const u = await newUser(db); const bank = await u.bank('100000')
    const { id } = await u.act('loan.create', { person_name: 'John', purpose: 'Business', amount: '20000', account_id: bank, date: D })
    expect([await u.bal(bank), Number((await u.loan(id)).principal_due), await u.net()]).toEqual([80000, 20000, 100000])
    await u.post({ type: 'loan_repay', loan_id: id, account_id: bank, principal: '8000', date: '2026-02-01' })
    let l = await u.loan(id)
    expect([await u.bal(bank), Number(l.principal_due), l.badges.includes('partial'), await u.net()]).toEqual([88000, 12000, true, 100000])
    await u.post({ type: 'loan_repay', loan_id: id, account_id: bank, principal: '12000', interest: '2000', date: '2026-03-01' })
    l = await u.loan(id)
    expect([await u.bal(bank), Number(l.total_due), Number(l.interest_received), l.state, l.settled_on, await u.net()]).toEqual([102000, 0, 2000, 'repaid', '2026-03-01', 102000])
  })
  test('7–8: borrowing and debt repayment', async () => {
    const u = await newUser(db); const bank = await u.bank('100000')
    const { id } = await u.act('debt.create', { lender: 'SACCO', amount: '50000', account_id: bank, date: D })
    expect([await u.bal(bank), Number((await u.read('get_overview')).liabilities), await u.net()]).toEqual([150000, 50000, 100000])
    await u.post({ type: 'debt_repay', liability_id: id, account_id: bank, principal: '10000', interest: '1000', date: '2026-02-10' })
    const [x] = await u.sql(`select sum(base_amount)::float8 s from live_entries e join ledger_accounts a on a.id = e.ledger_account_id where a.code = 'expense.loan_interest'`)
    expect([await u.bal(bank), Number((await u.read('get_overview')).liabilities), x.s, await u.net()]).toEqual([139000, 40000, 1000, 99000])
  })
  test('9: investment withdrawal, with and without a fee', async () => {
    const u = await newUser(db); const bank = await u.bank('0')
    const { id } = await u.act('investment.create', { name: 'Fund', existing: true, value: '100000', capital: '80000', date: '2026-01-02' })
    await u.post({ type: 'inv_withdraw', investment_id: id, account_id: bank, amount: '20000', date: D })
    let i = await u.inv(id)
    expect([Number(i.value), await u.bal(bank), await u.net(), Number(i.capital_withdrawn), Number(i.realised), Number(i.net_capital)]).toEqual([80000, 20000, 100000, 16000, 4000, 64000])
    await u.post({ type: 'inv_withdraw', investment_id: id, account_id: bank, amount: '10000', fee: '100', date: D })
    expect([await u.bal(bank), await u.net()]).toEqual([29900, 99900])
  })
  test('10: write-off, then recovery', async () => {
    const u = await newUser(db); const bank = await u.bank('50000')
    const { id } = await u.act('loan.create', { person_name: 'Ann', amount: '10000', account_id: bank, date: D })
    await u.post({ type: 'loan_writeoff', loan_id: id, amount: '10000', date: '2026-05-01' })
    const l = await u.loan(id)
    expect([Number((await u.read('get_overview')).receivable), Number(l.written_off), l.state, await u.net()]).toEqual([0, 10000, 'written_off', 40000])
    await expect(u.post({ type: 'loan_recover', loan_id: id, account_id: bank, amount: '10001', date: '2026-06-01' })).rejects.toThrow(/more than was written off/)
    await u.post({ type: 'loan_recover', loan_id: id, account_id: bank, amount: '4000', date: '2026-06-01' })
    expect(await u.net()).toBe(44000)
  })
  test('11: a valuation and the interest behind it are counted once, in any order', async () => {
    const e = { type: 'earning', category: 'income.interest', amount: '5000', destination: 'retained' }
    for (const order of ['interest first', 'valuation first', 'interest backdated later']) {
      const u = await newUser(db)
      const { id } = await u.act('investment.create', { name: 'MMF', amount: '100000', date: '2026-01-02' })
      const val = () => u.post({ type: 'valuation', investment_id: id, subject_id: id, value: '105000', date: '2026-02-01' })
      if (order === 'interest first') { await u.post({ ...e, investment_id: id, date: '2026-02-01' }); await val() }
      if (order === 'valuation first') { await val(); await u.post({ ...e, investment_id: id, included: true, date: '2026-02-01' }) }
      if (order === 'interest backdated later') { await val(); await u.post({ ...e, investment_id: id, date: '2026-01-31' }) }
      const i = await u.inv(id)
      expect([order, Number(i.value), Number(i.interest), Number(i.growth), await u.net()]).toEqual([order, 105000, 5000, 0, 105000])
    }
  })
})
