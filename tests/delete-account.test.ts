import { beforeAll, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser } from './harness'
let db: PGlite; beforeAll(async () => { db = await newDb() }, 60000)
const D = '2026-01-10'

test('an archived account is deleted with its transactions, and nothing else moves', async () => {
  const u = await newUser(db), food = (await u.read('get_bootstrap')).categories.find((c: any) => c.code === 'expense.food').id, a = await u.bank('1000', { name: 'Old' }), b = await u.bank('500', { name: 'New' })
  await u.post({ type: 'expense', account_id: a, category_id: food, amount: '200', date: D }); await u.post({ type: 'reconcile', subject_id: a, stated_balance: '750', reason: 'Counted', date: '2026-01-12' }); await u.post({ type: 'expense', account_id: b, category_id: food, amount: '50', date: D })
  await expect(u.act('account.delete', { id: a })).rejects.toThrow(/Archive this account first/)
  await u.act('record.archive', { id: a })
  const p = await u.preview('account.delete', { id: a }); expect([Number(p.net_before), Number(p.net_after), p.changes]).toEqual([1200, 450, []]); expect(await u.net()).toBe(1200)
  expect((await u.act('account.delete', { id: a })).reversed).toBe(3)
  expect([await u.net(), await u.bal(b), (await u.read('list_accounts')).map((x: any) => x.name)]).toEqual([450, 450, ['New']])
  expect([(await u.read('list_transactions', {})).total, (await u.read('list_transactions', { status: 'void' })).total]).toEqual([2, 3])
  const c = await u.read('get_change', '2025-12-31', '2026-02-01'); expect([Number(c.net_to), c.parts.fx, Number(c.parts.spending)]).toEqual([450, undefined, -50])
  await expect(u.act('account.delete', { id: a })).rejects.toThrow(/not found/)
})
test('the preview names other balances that would move, and matches what happens', async () => {
  const u = await newUser(db), a = await u.bank('1000', { name: 'Old' }), b = await u.bank('500', { name: 'New' }); await u.post({ type: 'transfer', from_id: a, to_id: b, amount: '300', date: D }); await u.act('record.archive', { id: a })
  const p = await u.preview('account.delete', { id: a }); expect(p.changes.map((x: any) => [x.name, Number(x.before), Number(x.after)])).toEqual([['New', 800, 500]])
  await u.act('account.delete', { id: a }); expect([await u.bal(b), await u.net()]).toEqual([500, Number(p.net_after)])
})
test('it is refused, with nothing changed, when other records depend on it', async () => {
  const u = await newUser(db), a = await u.bank('1000', { name: 'Old' }), b = await u.bank('0', { name: 'New' }), loan = (await u.act('loan.create', { person_name: 'Ann', purpose: 'x', amount: '400', account_id: a, date: D })).id
  await u.post({ type: 'loan_repay', loan_id: loan, account_id: b, amount: '100', principal: '100', date: '2026-01-11' }); await u.act('record.archive', { id: a })
  const was = await u.net(); await expect(u.act('account.delete', { id: a })).rejects.toThrow(/other records depend/); expect([await u.net(), await u.bal(b), (await u.read('list_accounts')).length]).toEqual([was, 100, 2])
})
test('a bill paid from it stays and asks for an account; goals stop pointing at it; others cannot delete it', async () => {
  const u = await newUser(db), v = await newUser(db), boot = await u.read('get_bootstrap'), rent = boot.categories.find((c: any) => c.class === 'expense').id, a = await u.bank('1000'), b = await u.bank('10', { name: 'New' })
  await u.act('schedule.create', { type: 'expense', title: 'Rent', payload: { account_id: a, category_id: rent, amount: '5' }, unit: 'month', start_date: boot.today, mode: 'auto' })
  await u.act('goal.create', { name: 'G', kind: 'linked', target_amount: '5000', links: [a, b] }); await u.act('record.archive', { id: a })
  await expect(v.act('account.delete', { id: a })).rejects.toThrow(/not found/)
  await u.act('account.delete', { id: a }); const s = (await u.read('list_schedules'))[0]; expect([s.title, s.mode, s.payload.account_id, s.last_error]).toEqual(['Rent', 'confirm', undefined, null])
  expect((await u.sql('select ledger_account_id from public.goal_links')).map(x => x.ledger_account_id)).toEqual([b])
  await expect(u.sql('select app.delete_account($1)', [b])).rejects.toThrow(/permission denied/)
})
