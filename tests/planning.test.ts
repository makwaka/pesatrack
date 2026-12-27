import { describe, expect, test } from 'vitest'
import { budgetTotals, fullMonths, futurePassive, goalPlan, growth, monthPlan, perMonth } from '../src/lib/plan'
import { buildEvents, buildNotices, prefsOf } from '../src/lib/agenda'
import { csvCell, pdfText } from '../src/lib/export'
import type { BudgetData, Flow, Goal, Schedule } from '../src/lib/types'

const goal = (x: Partial<Goal>): Goal => ({ id: 'g', name: 'Goal', description: null, kind: 'net_worth', target_amount: '1000000', start_date: '2026-01-01', start_amount: '0', target_date: null, manual_amount: null, monthly_target: null, expected_return: null, priority: 'medium', icon: 'target', status: 'active', completed_on: null, current: '0', links: [], ...x })
describe('goals', () => {
  test('percent, remaining and what is needed each month', () => {
    const p = goalPlan(goal({ current: '400000', target_date: '2027-01-01' }), '2026-07-02')
    expect([p.pct.toNumber(), p.left.toNumber(), p.daysLeft]).toEqual([40, 600000, 183])
    expect(p.monthly!.toNumber()).toBeCloseTo(600000 / (183 / (365.25 / 12)), 1); expect(p.pace).toBe('behind')
  })
  test('99.996% is never shown as reached', () => expect(goalPlan(goal({ current: '999960' }), '2026-07-02')).toMatchObject({ reached: false }))
  test('expected growth lowers what is needed, and the plan then lands on the target', () => {
    const g = { current: '400000', target_date: '2028-07-02' }, flat = goalPlan(goal(g), '2026-07-02').monthly!, grown = goalPlan(goal({ ...g, expected_return: '10' }), '2026-07-02').monthly!
    expect(grown.lt(flat)).toBe(true)
    let v = 400000; const r = 1.1 ** (1 / 12), n = 731 / (365.25 / 12); v = 400000 * r ** n + grown.toNumber() * ((r ** n - 1) / (r - 1)); expect(v).toBeCloseTo(1000000, -1)
  })
  test('clearing debt counts down', () => {
    const p = goalPlan(goal({ kind: 'debt_free', target_amount: null, start_amount: '500000', current: '200000', target_date: '2027-01-01' }), '2026-07-02')
    expect([p.pct.toNumber(), p.left.toNumber(), p.pace]).toEqual([60, 200000, 'ahead']); expect(goalPlan(goal({ kind: 'debt_free', target_amount: null, start_amount: '500000', current: '0' }), '2026-07-02').reached).toBe(true)
  })
  test('a new goal with no pace yet has no estimated date', () => expect(goalPlan(goal({ start_date: '2026-07-01', current: '500' }), '2026-07-02').eta).toBeNull())
  test('estimates from the monthly plan, else from past pace', () => {
    expect(goalPlan(goal({ current: '400000', monthly_target: '100000' }), '2026-07-02')).toMatchObject({ eta: '2027-01-02', basis: 'plan' })
    expect(goalPlan(goal({ current: '500000' }), '2026-07-02').basis).toBe('pace')
    expect(goalPlan(goal({ current: '-5000', start_amount: '1000' }), '2026-07-02').eta).toBeNull()
  })
  test('a passed date does not divide by zero', () => expect(goalPlan(goal({ current: '5', target_date: '2026-02-01' }), '2026-07-02')).toMatchObject({ monthly: null, pace: 'behind' }))
})
describe('budgets and income', () => {
  const line = (id: string, spent: string, x = {}) => ({ category_id: id, name: id, period: 'month' as const, amount: '100', carried: '0', available: '100', spent, rollover: false, alerts: [75, 90, 100], since: '2026-01-01', ...x })
  const cat = (id: string, spent: string, later: string | null, parent_id: string | null = null) => ({ id, name: id, parent_id, spent, year: spent, usual: null, later })
  const b = (x: Partial<BudgetData>): BudgetData => ({ month: '2026-07-01', today: '2026-07-10', usual_months: 0, lines: [], categories: [], ...x })
  test('a subcategory budget inside its parent budget is counted once', () => { const t = budgetTotals(b({ lines: [line('food', '60'), line('snacks', '20')], categories: [cat('food', '40', null), cat('snacks', '20', null, 'food')] })); expect([t.budget.toNumber(), t.used.toNumber(), t.spent.toNumber()]).toEqual([100, 60, 60]) })
  test('projection: usual later spending, then straight pace, then nothing in the first week', () => {
    expect(budgetTotals(b({ usual_months: 3, categories: [cat('rent', '35000', '0'), cat('food', '4000', '9000')] })).likely!.toNumber()).toBe(48000)
    expect(budgetTotals(b({ categories: [cat('food', '1000', null)] })).likely!.toNumber()).toBe(3100); expect(budgetTotals(b({ today: '2026-07-03', categories: [cat('food', '1000', null)] })).likely).toBeNull()
  })
  const fl = (date: string, amount: string, x: Partial<Flow> = {}): Flow => ({ date, amount, category_id: 'c', name: 'Interest', parent_id: null, code: 'income.interest', flow: 'passive', source: 'MMF', source_id: 'i', cash: false, ...x })
  test('averages use full months only, and growth needs six', () => { expect(fullMonths('2026-07-10', '2026-06-05')).toEqual(['2026-06-01']); expect(fullMonths('2026-07-10', '2026-07-01')).toEqual([]); expect(growth([fl('2026-06-01', '10')], '2026-07-10', '2026-03-01')).toBeNull(); expect(growth([fl('2026-02-01', '100'), fl('2026-05-01', '150')], '2026-07-10', '2026-01-01')!.toNumber()).toBe(50) })
  test('expected passive income uses the stated rate instead of, not on top of, what was paid', () => expect(futurePassive([fl('2026-06-01', '900'), fl('2026-06-01', '300', { source_id: 'x' })], [{ id: 'i', rate: '12', value: '100000', base_value: '100000', closed_on: null } as any], '2026-07-10', '2026-06-01').toNumber()).toBe(1300))
})
const sched = (x: Partial<Schedule>): Schedule => ({ id: 's', title: 'Rent', type: 'expense', payload: { amount: '35000' }, unit: 'month', every: 1, start_date: '2026-01-01', active_from: '2026-01-01', end_date: null, remind_days: 3, mode: 'confirm', paused: false, notes: null, last_error: null, currency: 'KES', names: {}, due: [], next: null, recent: [], ...x })
describe('calendar and notifications', () => {
  const none = { loans: [], debts: [], investments: [], goals: [] }, base = { today: '2026-07-10', prefs: prefsOf(null), state: {}, schedules: [], ...none }
  test('events are placed by date and kept to the range', () => { const e = buildEvents({ from: '2026-07-01', to: '2026-07-31', schedules: [sched({})], dates: [{ id: 's', date: '2026-07-05', state: null, transaction_id: null }, { id: 's', date: '2026-08-05', state: null, transaction_id: null }], ...none, goals: [goal({ target_date: '2026-07-02' })] }); expect(e.map(x => [x.date, x.lane])).toEqual([['2026-07-02', 'goal'], ['2026-07-05', 'out']]) })
  test('budget alerts move up through the limits and use one key each', () => {
    const at = (spent: string) => buildNotices({ ...base, budgets: { month: '2026-07-01', today: '2026-07-10', usual_months: 0, categories: [], lines: [{ category_id: 'f', name: 'Food', period: 'month', amount: '100', carried: '0', available: '100', spent, rollover: false, alerts: [75, 90, 100], since: '' }] } }).map(n => [n.title, n.key])
    expect(at('74')).toEqual([]); expect(at('75')[0]).toEqual(['Food has used 75% of its budget', 'budget:f:2026-07-01:75']); expect(at('92')[0][1]).toMatch(/:90$/); expect(at('100')[0][0]).toBe('Food has used its whole budget'); expect(at('130')[0][0]).toBe('Food is over budget')
  })
  test('repeating items: due, coming and paused; titles never hold an amount', () => {
    const n = buildNotices({ ...base, schedules: [sched({ due: ['2026-07-10'], next: '2026-08-10' }), sched({ id: 't', title: 'Salary', next: '2026-07-12' }), sched({ id: 'p', paused: true, due: ['2026-07-01'] })] })
    expect(n.map(x => x.title)).toEqual(['Rent is due today', 'Salary is in 2 days']); expect(n.every(x => !/\d{4}/.test(x.title))).toBe(true)
  })
  test('dismissed stays gone, switched-off kinds stay quiet', () => { const s = [sched({ due: ['2026-07-10'] })], k = buildNotices({ ...base, schedules: s })[0].key; expect(buildNotices({ ...base, schedules: s, state: { [k]: 'dismissed' } })).toEqual([]); expect(buildNotices({ ...base, schedules: s, state: { [k]: 'read' } })[0].read).toBe(true); expect(buildNotices({ ...base, schedules: s, prefs: prefsOf({ off: ['repeating'] }) })).toEqual([]) })
  test('a goal that began past a milestone is not congratulated for it', () => { expect(buildNotices({ ...base, goals: [goal({ start_amount: '300000', current: '320000' })] })).toEqual([]); expect(buildNotices({ ...base, goals: [goal({ start_amount: '300000', current: '520000' })] })[0].title).toBe('Goal is past 50%') })
})
test('exports: formulas are disarmed, numbers are not, unusual letters survive in PDF', () => {
  expect([csvCell('=1+1'), csvCell('-5.00', false), csvCell('a,"b"'), csvCell('@x')]).toEqual(["'=1+1", '-5.00', '"a,""b"""', "'@x"])
  expect(pdfText('−5 Zoë Ĝ “ok” 王')).toBe('-5 Zoë G "ok" ?')
})
describe('a month with bills', () => {
  const line = (category_id: string, available: string, spent: string, period: 'month' | 'year' = 'month') => ({ category_id, name: category_id, period, amount: available, carried: '0', available, spent, rollover: false, alerts: [], since: '2026-12-01' })
  const cat = (id: string, spent: string, parent_id: string | null = null) => ({ id, name: id, parent_id, spent, year: spent, usual: null, later: null })
  const parents = new Map<string, string | null>([['food', null], ['rent', null], ['lunch', 'food'], ['power', null], ['misc', null]])
  const b: BudgetData = { month: '2026-12-01', today: '2026-12-27', usual_months: 0, lines: [line('food', '15000', '9000'), line('lunch', '4000', '1000'), line('misc', '5000', '6000'), line('power', '3000', '500'), line('rent', '90000', '0', 'year')], categories: [cat('food', '8000'), cat('lunch', '1000', 'food'), cat('misc', '6000'), cat('power', '500'), cat('rent', '20000')] }
  test('spent, bills to pay and everyday amounts add up, with nothing counted twice', () => {
    const p = monthPlan(b, [{ amount: 20000, category_id: 'rent', state: 'recorded' }, { amount: 7000, category_id: 'rent', state: null }, { amount: 2000, category_id: 'power', state: null }, { amount: 999, category_id: 'food', state: 'skipped' }, { amount: 1000, category_id: 'lunch', state: null }], parents)
    // food 15,000 - 9,000 - a 1,000 lunch bill = 5,000. power 3,000 - 500 - 2,000 = 500. misc is over, so nothing is left of it.
    expect([p.spent, p.toPay, p.everyday, p.expected].map(Number)).toEqual([35500, 10000, 5500, 51000])
  })
  test('bills that are not monthly are spread out', () => { expect(Number(perMonth(12000, 'month', 12))).toBe(1000); expect(Number(perMonth(700, 'week', 1))).toBeCloseTo(3043.75, 2); expect(Number(perMonth(500, 'once', 1))).toBe(0) })
})
