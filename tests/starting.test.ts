import { expect, test } from 'vitest'
import { newDb, newUser } from './harness'
import { addedBetween, monthEnd } from '../src/lib/plan'
import { insights, review } from '../src/lib/insights'
import { forms, fromSchedule, payloadOf, recordArgs, type FormCtx, type V } from '../src/lib/forms'
import type { Added } from '../src/lib/types'

const today = '2026-12-27', n = (x: any) => Math.round(Number(x) * 100) / 100
const setup = async () => { const db = await newDb(); await db.exec(`create or replace function app.today() returns date language sql stable as $$ select date '${today}' $$`); return { db, u: await newUser(db) } }

// The case that was reported: one early debt, then the real balances entered at the end of the month.
test('money you already had is where you start, not growth', async () => {
  const { db, u } = await setup(), cat = (await u.read('get_bootstrap')).categories, food = cat.find((c: any) => c.code === 'expense.food').id
  await u.act('debt.create', { lender: 'Shop', category: 'Personal loan', amount: '11050', source: 'opening', interest_type: 'none', frequency: 'once', date: '2026-11-20' })
  const bank = await u.bank('1500000', { date: today }); await u.act('account.create', { name: 'M-Pesa', category: 'M-Pesa', opening_balance: '271050', date: today })
  await u.post({ type: 'expense', account_id: bank, category_id: food, amount: '2000', date: today })
  const c = await u.read('get_change', '2026-11-30', today), added = await u.read('get_added') as Added[], dash = await u.read('get_dashboard', '2026-12-01', today)
  expect([n(c.net_from), n(c.net_to), c.parts.added]).toEqual([1760000, 1758000, undefined]) // already there when December began
  expect(added.map(x => [x.date, x.kind, n(x.amount)])).toEqual([['2026-11-20', 'cash', 1771050], ['2026-11-20', 'payable', -11050]])
  expect(n(addedBetween(added, '2026-11-30', today))).toBe(0); expect(n(addedBetween(added, '2026-11-01', today, x => x.kind === 'payable'))).toBe(-11050)
  expect(n(Number(c.net_to) - Number(c.net_from))).toBe(-2000) // only the food changed net worth
  const line = insights({ today, first: '2026-11-20', dash, added, flows: [], loans: [], investments: [], safety: { months: null, parts: [] } as any, freedom: null, slices: [] }).find(x => x.key === 'net')!
  expect(line.tone).toBe('bad'); expect(JSON.stringify(line.text)).toContain('2000')
  const was = await u.read('get_dashboard', '2026-11-01', '2026-11-30'), before = await u.read('get_change', '2026-10-31', '2026-11-30'), r = review({ today, month: '2026-12-01', first: '2026-11-20', now: dash, was, change: c, before, flows: [], loans: [], debts: [], goals: [], goalPct: () => null as any, events: [] }), f = (l: string) => n(r.figures.find(x => x.label === l)!.now)
  expect([f('Opening net worth'), f('Change in net worth'), f('Closing net worth')]).toEqual([1760000, -2000, 1758000]); expect(r.achieved).toEqual([])
  // nobody else can see it, and a visitor is refused
  expect(await (await newUser(db)).read('get_added')).toEqual([]); await expect(u.sql('select public.get_added()', [], 'anon')).rejects.toThrow(/permission denied/)
})
test('a removed opening balance stops counting', async () => {
  const { u } = await setup(); await u.bank('500', { date: today }); const t = (await u.read('list_transactions', { types: ['opening'] })).rows[0]
  await u.act('txn.void', { id: t.id, reason: 'x' }); expect(await u.read('get_added')).toEqual([])
})
test('a bill is added, edited and paid with its own short form', async () => {
  const { u } = await setup(), bank = await u.bank('50000'), boot = await u.read('get_bootstrap'), c = { boot, accounts: await u.read('list_accounts'), investments: [], loans: [], people: [], debts: [], assets: [] } as unknown as FormCtx, rent = boot.categories.find((k: any) => k.code === 'expense.rent').id
  expect(boot.categories.find((k: any) => k.code === 'expense.other').name).toBe('Miscellaneous')
  const save = (k: string, a: V) => { const d = forms[k], v = { date: today, ...d.init?.(c, a), ...a }; return u.act(typeof d.action === 'string' ? d.action : d.action(v), payloadOf(d, v, c)) }, find = async () => (await u.read('list_schedules'))[0]
  await save('bill', { title: 'House rent', amount: '20000', category_id: rent, start_date: '2027-01-01' })
  let s = await find(); expect(s).toMatchObject({ type: 'expense', title: 'House rent', unit: 'month', every: 1, next: '2027-01-01', mode: 'confirm', payload: { account_id: bank, description: 'House rent' } })
  await save('editBill', { ...fromSchedule(s), title: 'Rent', amount: '21000' }); s = await find(); expect(s).toMatchObject({ title: 'Rent', payload: { amount: '21000', description: 'Rent' } })
  await save('expense', { ...recordArgs(s, '2027-01-01', today), repeat: 'once' }); expect(await u.bal(bank)).toBe(29000)
  expect((await u.read('get_schedule_dates', '2027-01-01', monthEnd('2027-01-01')))[0]).toMatchObject({ state: 'recorded' }); expect((await find()).next).toBe('2027-02-01')
})
// Balances entered as at 27 December, with expenses from different days before and after it.
test('expenses from before the balance date never make net worth start below zero or jump', async () => {
  const { u } = await setup(), food = (await u.read('get_bootstrap')).categories.find((c: any) => c.code === 'expense.food').id, bank = await u.bank('100000', { date: '2026-12-26' }), spend = (amount: string, date: string) => u.post({ type: 'expense', account_id: bank, category_id: food, amount, date })
  await spend('3000', '2026-11-20'); await spend('5000', '2026-12-05'); await spend('900', today)
  expect([await u.net(), await u.bal(bank)]).toEqual([99100, 99100])
  const line = (await u.read('get_history', 'day')).rows.map((r: any) => n(r.net)); expect([line[0], line.at(-1), Math.min(...line), Math.max(...line)]).toEqual([105000, 99100, 99100, 105000]); expect(line.every((v: number, i: number) => !i || v <= line[i - 1])).toBe(true)
  const c = await u.read('get_change', '2026-11-30', today); expect([n(c.net_from), n(c.net_to), c.parts]).toEqual([105000, 99100, { spending: '-5900.0000' }])
  const all = await u.read('get_change', '2026-11-19', today); expect([n(all.net_from), n(all.parts.added), n(all.parts.spending)]).toEqual([0, 108000, -8900])
  const d = await u.read('get_dashboard', '2026-12-01', today); expect([n(d.net_month_start), n(d.net_yesterday), n(d.peak.value)]).toEqual([105000, 100000, 105000])
  const f = await u.read('get_cash_flow', '2026-12-01', today); expect([n(f.opening), n(f.closing), n(f.fx), f.rows.map((r: any) => r.type)]).toEqual([105000, 99100, 0, ['expense']])
  expect((await u.read('list_transactions', { account_id: bank })).rows.map((r: any) => [r.date, n(r.balance)])).toEqual([[today, 99100], ['2026-12-26', 100000], ['2026-12-05', 100000], ['2026-11-20', 105000]])
})
// One form for what is paid and what is still to pay.
test('spending is saved as paid or still to pay, and a date ahead means still to pay', async () => {
  const { u } = await setup(), bank = await u.bank('50000'), boot = await u.read('get_bootstrap'), c = { boot: { ...boot, today }, accounts: await u.read('list_accounts'), investments: [], loans: [], people: [], debts: [], assets: [] } as unknown as FormCtx, net = boot.categories.find((k: any) => k.code === 'expense.internet').id, d = forms.spending
  const open = (a: V): V => ({ date: today, ...d.init!(c, a), ...a }), save = (v: V) => { expect(d.check!(v, c)).toBeUndefined(); return u.act((d.action as (v: V) => string)(v), payloadOf(d, v, c)) }, dates = () => u.read('get_schedule_dates', '2026-12-01', '2027-01-31')
  await save(open({ description: 'Wi-Fi', amount: '3000', category_id: net, date: '2026-12-10' })); expect([await u.bal(bank), await dates()]).toEqual([47000, []])
  const v = d.derive!(open({ description: 'Wi-Fi', amount: '3000', category_id: net, date: '2026-12-30' }), 'date', c); expect([v.status, v.start_date]).toEqual(['due', '2026-12-30'])
  await save(v); expect(await u.bal(bank)).toBe(47000); expect((await dates()).map((x: any) => [x.date, x.state])).toEqual([['2026-12-30', null]]) // once only
  await save(open({ status: 'due', description: 'Rent', amount: '20000', category_id: net, start_date: '2026-12-31', repeat: 'month:1' })); expect((await dates()).map((x: any) => x.date)).toEqual(['2026-12-30', '2026-12-31', '2027-01-31'])
  expect((await u.read('list_schedules')).map((s: any) => [s.title, s.unit, s.payload.account_id])).toEqual([['Wi-Fi', 'once', bank], ['Rent', 'month', bank]])
  expect(d.check!(open({ status: 'due', start_date: '2026-12-01' }), c)).toMatch(/has passed/)
})
