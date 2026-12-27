import { beforeAll, expect, test } from 'vitest'
import { newDb, newUser } from './harness'
import { seedDemo } from '../src/lib/demo'
import { forms, fromGoal, fromSchedule, payloadOf, recordArgs, recordForm, type FormCtx, type V } from '../src/lib/forms'
import type { Goal, Schedule } from '../src/lib/types'

// Goes through the same steps as the screen: open a form with its starting values, then save what it would send.
const today = '2026-12-27'; let u: Awaited<ReturnType<typeof newUser>>, c: FormCtx
beforeAll(async () => {
  const db = await newDb(); await db.exec(`create or replace function app.today() returns date language sql stable as $$ select date '${today}' $$`); u = await newUser(db); await seedDemo((a, p) => u.act(a, p), today, (await u.read('get_bootstrap')).categories)
  c = { boot: await u.read('get_bootstrap'), accounts: await u.read('list_accounts'), investments: await u.read('list_investments'), loans: await u.read('list_loans'), people: await u.read('list_people'), debts: await u.read('list_debts'), assets: await u.read('list_assets') }
}, 60000)
const save = (key: string, args: V) => { const def = forms[key], v = { date: today, ...def.init?.(c, args), ...args }; return u.act(typeof def.action === 'string' ? def.action : def.action(v), payloadOf(def, v, c)) }
const schedules = () => u.read('list_schedules') as Promise<Schedule[]>, cat = (code: string) => c.boot.categories.find(k => k.code === code)!.id
test('every form can be opened and prepared with nothing filled in, edit forms from their record', () => { const rec: V = { editAccount: c.accounts, editInvestment: c.investments, editLoan: c.loans, editDebt: c.debts, editAsset: c.assets, editPerson: c.people }; for (const [k, def] of Object.entries(forms)) { const a: V = rec[k] ? { id: rec[k][0].id } : {}, v = { date: today, ...def.init?.(c, a), ...a }; expect(() => { payloadOf(def, v, c); def.fields.forEach(f => (!f.when || f.when(v, c)) && f.options?.(c, v)); def.check?.(v, c) }, k).not.toThrow() } })
test('opening and saving a repeating item unchanged keeps it as it was', async () => { const before = await schedules(); expect(before.length).toBe(6); for (const s of before) await save('editSchedule', fromSchedule(s)); const bare = (ss: Schedule[]) => ss.map(s => ({ ...s, payload: Object.fromEntries(Object.entries(s.payload).filter(([, x]) => x !== null)) })); expect(bare(await schedules())).toEqual(bare(before)) })
test('each kind of repeating item can be added, edited and cleared of its end date', async () => {
  const inv = c.investments[0].id, [a, b] = c.accounts.map(x => x.id)
  for (const x of [{ type: 'expense', category_id: cat('expense.rent'), amount: '100' }, { type: 'income', category_id: cat('income.salary'), amount: '100' }, { type: 'transfer', from_id: a, to_id: b, amount: '100' }, { type: 'contribution', investment_id: inv, account_id: 'outside', amount: '100' }, { type: 'earning', investment_id: inv, amount: '100' }, { type: 'reminder' }] as V[]) {
    const { id } = await save('schedule', { ...x, title: 'T ' + x.type, end_date: '2028-01-01', freq: 'custom', n: '5', per: 'week' }), find = async () => (await schedules()).find(s => s.id === id)!
    expect(await find()).toMatchObject({ type: x.type, unit: 'week', every: 5, end_date: '2028-01-01' }); await save('editSchedule', { ...fromSchedule(await find()), end_date: '', title: 'New' }); expect(await find()).toMatchObject({ type: x.type, title: 'New', end_date: null })
    if (x.type !== 'reminder') { const s = await find(), r = await save(recordForm[s.type], { ...recordArgs(s, s.due[0], today), repeat: 'once' }); expect(r.id).toBeTruthy(); expect((await find()).due).toEqual([]) }
  }
})
test('"Does this repeat?" on a normal expense creates the repeating item once', async () => { const n = (await schedules()).length; await save('expense', { account_id: c.accounts[0].id, category_id: cat('expense.rent'), amount: '10', repeat: 'month:1' }); await save('expense', { account_id: c.accounts[0].id, category_id: cat('expense.rent'), amount: '10' }); expect((await schedules()).length).toBe(n + 1) })
test('opening and saving a goal or budget unchanged keeps it as it was', async () => {
  const g = await u.read('list_goals') as Goal[]; for (const x of g) await save('editGoal', fromGoal(x)); expect(await u.read('list_goals')).toEqual(g)
  await save('budget', { category_id: cat('expense.rent'), amount: '1', alerts: '50, 100' }); expect((await u.read('get_budgets', '2026-12-01')).lines.find((l: any) => l.category_id === cat('expense.rent'))).toMatchObject({ amount: expect.stringMatching(/^1(\.0+)?$/), alerts: [50, 100] })
})
