import type { Json } from './types'
type Act = (action: string, p: Json) => Promise<Json>
const iso = (d: Date) => d.toISOString().slice(0, 10)
const add = (day: string, n: number) => { const d = new Date(day + 'T00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d) }
const wobble = [0, 1200, -800, 2100, -1500, 600, 1700, -400, 900, -1100, 300, 1400, -600, 800]

/** Fourteen months of made-up records that always end, on whatever day it is opened, at a net worth of KES 3,850,000. */
export function demoSteps(today: string) {
  const [y, m] = today.split('-').map(Number), first = (k: number) => iso(new Date(Date.UTC(y, m - 1 - k, 1)))
  const on = (k: number, d: number) => { const x = add(first(k), d - 1); return x > today ? today : x }
  const steps: { date: string; key?: string; action: string; p: Json }[] = [], S = first(13)
  const step = (date: string, action: string, p: Json, key?: string) => steps.push({ date, action, p: { date, ...p }, key }), post = (date: string, type: string, p: Json) => step(date, 'txn.post', { type, ...p })
  let bank = 0 // what every step does to the bank account, so its opening balance can be worked out last
  const flow = (n: number) => { bank += n; return String(Math.abs(n)) }

  const bankStep = { date: S, action: 'account.create', key: 'bank', p: { date: S, name: 'Bank account', category: 'Bank current account', color: '#2563EB', spendable: true, opening_balance: '0' } }; steps.push(bankStep)
  step(S, 'account.create', { name: 'M-Pesa', category: 'M-Pesa', color: '#1B6146', spendable: true, opening_balance: '25000' }, 'mpesa')
  step(S, 'account.create', { name: 'Cash in hand', category: 'Physical cash', color: '#A16207', spendable: true, opening_balance: '5000' }, 'cash')
  step(S, 'account.create', { name: 'Emergency savings', category: 'Emergency savings', color: '#0E7490', spendable: false, opening_balance: '120000' }, 'safety')
  const invest = (key: string, name: string, category: string, value: number, capital: number, x: Json = {}) => step(S, 'investment.create', { name, category, existing: true, value: String(value), capital: String(capital), ...x }, key)
  invest('mmf', 'Money Market Fund', 'Money Market Fund', 189100, 180000, { liquidity: 'Within a week', annual_rate: '10.2' }); invest('deposits', 'SACCO Deposits', 'SACCO deposits', 240000, 240000, { liquidity: 'Longer than a month' }); invest('shares', 'SACCO Shares', 'SACCO shares', 214000, 200000)
  invest('bonds', 'Treasury Bonds', 'Treasury bonds', 475000, 450000, { liquidity: 'Locked until maturity', maturity_date: add(today, 75) }); invest('stocks', 'Stocks', 'Stocks and shares', 100000, 100000, { liquidity: 'Within a week' }); invest('chama', 'Chama', 'Chama', 115000, 115000)
  step(S, 'debt.create', { lender: 'Umoja SACCO', category: 'SACCO loan', purpose: 'Rental rooms', amount: '630000', source: 'opening', interest_type: 'percent_month', interest_value: '1', frequency: 'monthly', installment: '20000', first_payment: first(12) }, 'sacco')
  step(S, 'asset.create', { name: 'Rental rooms, Ruiru', category: 'Rental property', location: 'Ruiru', existing: true, full_value: '790000', ownership: '100', purchase_price: '700000', growth_rate: '6', liability_id: '$sacco' }, 'rooms')
  step(S, 'asset.create', { name: 'Toyota Vitz', category: 'Vehicle', existing: true, full_value: '520000', ownership: '100', purchase_price: '650000', growth_rate: '-12' }, 'car')

  let owed = 630000
  for (let k = 13; k >= 0; k--) {
    const w = k ? wobble[k] : 0, spend = { food: 18000 + w, transport: 9000 - w / 2, utilities: 6500 }
    post(on(k, 1), 'income', { account_id: '$bank', category_id: '@income.salary', amount: flow(k ? 150000 : 185000) }); post(on(k, 12), 'income', { account_id: '$bank', category_id: '@income.side_hustle', amount: flow(k ? 25000 + w * 4 : 45000) })
    post(on(k, 5), 'income', { account_id: '$bank', category_id: '@income.rent', amount: flow(12000), asset_id: '$rooms' }); post(on(k, 2), 'expense', { account_id: '$bank', category_id: '@expense.rent', amount: flow(-35000) }); post(on(k, 4), 'expense', { account_id: '$bank', category_id: '@expense.education', amount: flow(-8000) })
    const interest = Math.round(owed * 0.01), family = 85500 - 18000 - 9000 - 6500 - 35000 - 8000 - (k ? 5000 : interest)
    post(on(k, 6), 'debt_repay', { liability_id: '$sacco', account_id: '$bank', principal: '15000', interest: String(interest) }); flow(-15000 - interest); owed -= 15000
    post(on(k, 2), 'transfer', { from_id: '$bank', to_id: '$mpesa', amount: flow(-(spend.food + spend.transport + spend.utilities + family)) })
    post(on(k, 15), 'expense', { account_id: '$mpesa', category_id: '@expense.food', amount: String(spend.food) }); post(on(k, 18), 'expense', { account_id: '$mpesa', category_id: '@expense.transport', amount: String(spend.transport) }); post(on(k, 8), 'expense', { account_id: '$mpesa', category_id: '@expense.electricity', amount: String(spend.utilities) }); post(on(k, 20), 'expense', { account_id: '$mpesa', category_id: '@expense.family', amount: String(family) })
    if (k < 13) {
      post(on(k, 3), 'transfer', { from_id: '$bank', to_id: '$safety', amount: flow(-10000) })
      for (const [key, n] of [['mmf', 40000], ['deposits', 20000], ['chama', 5000]] as const) post(on(k, 3), 'contribution', { investment_id: '$' + key, account_id: '$bank', amount: flow(-n) })
    }
    const earn = (key: string, category: string, n: number, d: number) => post(on(k, d), 'earning', { investment_id: '$' + key, category, destination: 'retained', amount: String(n) })
    earn('mmf', 'income.interest', k ? 2000 + (13 - k) * 300 : 6500, 21)
    if (k === 10) { earn('deposits', 'income.interest', 45000, 14); earn('shares', 'income.dividend', 16000, 14) }
    if (k === 6 || k === 0) earn('bonds', 'income.coupon', 10000, 10)
    const shares = ({ 9: 75000, 5: 25000, 0: 50000 } as Record<number, number>)[k]; if (shares) post(on(k, 19), 'contribution', { investment_id: '$stocks', account_id: '$bank', amount: flow(-shares) })
  }
  const worth = (k: number, d: number, key: string, value: number) => post(on(k, d), 'valuation', { subject_id: '$' + key, value: String(value) })
  worth(11, 24, 'stocks', 94000); worth(7, 24, 'stocks', 176000); worth(3, 24, 'stocks', 210000); worth(0, 22, 'stocks', 265000)
  worth(7, 26, 'chama', 115000 + 6 * 5000 + 13000); worth(0, 22, 'chama', 200000)
  // values checked against a statement, with no change, so time-weighted returns can be worked out
  worth(9, 18, 'stocks', 94000); worth(5, 18, 'stocks', 176000); worth(12, 26, 'chama', 120000); worth(10, 26, 'chama', 130000); worth(4, 26, 'chama', 173000); worth(2, 26, 'chama', 183000)
  for (const k of [11, 8, 5, 2]) worth(k, 26, 'deposits', 240000 + 20000 * (13 - k) + (k < 10 ? 45000 : 0))
  post(on(5, 11), 'valuation', { subject_id: '$rooms', full_value: '820000', ownership: '100' }); post(on(3, 11), 'valuation', { subject_id: '$car', full_value: '450000', ownership: '100' })

  const lend = (key: string, person: string, purpose: string, amount: number, date: string, promised_date?: string, x: Json = {}) => { flow(-amount); step(date, 'loan.create', { person_name: person, purpose, amount: String(amount), source: 'account', account_id: '$bank', promised_date, recovery: 'expected', ...x }, key) }
  const back = (key: string, date: string, principal: number, interest = 0) => { flow(principal + interest); post(date, 'loan_repay', { loan_id: '$' + key, account_id: '$bank', principal: String(principal), interest: String(interest) }) }
  lend('grace', 'Grace Achieng', 'School fees', 20000, on(8, 9), on(6, 9)); back('grace', on(6, 7), 20000)
  lend('james', 'James Otieno', 'Other', 30000, on(6, 16)); lend('john', 'John Kamau', 'Business capital', 50000, on(4, 7), add(today, -7)); lend('peter', 'Peter Mwangi', 'Vehicle repairs', 25000, on(3, 14), add(today, 12)); back('peter', on(1, 13), 10000)
  lend('mary', 'Mary Wanjiku', 'School fees', 30000, on(2, 8), add(today, 2)); lend('david', 'David Ouma', 'Personal emergency', 25000, on(1, 10), add(today, 19))
  step(on(9, 6), 'debt.create', { lender: 'Mobile loan', category: 'Mobile loan', amount: flow(15000), source: 'account', account_id: '$bank', promised_date: on(8, 6) }, 'mobile'); post(on(8, 4), 'debt_repay', { liability_id: '$mobile', account_id: '$bank', principal: '15000', interest: '900' }); flow(-15900)
  step(on(2, 9), 'debt.create', { lender: 'Brian Kiprop', category: 'Borrowed from a friend', purpose: 'Roof repairs', amount: flow(80000), source: 'account', account_id: '$bank', promised_date: add(today, 40) }, 'brian'); post(on(2, 10), 'asset_buy', { subject_id: '$rooms', account_id: '$bank', amount: flow(-80000) })
  bankStep.p.opening_balance = String(70000 - bank)
  // plans: they point at the records above and never change a balance
  for (const [c, n, x] of [['food', 20000, {}], ['transport', 9500, {}], ['electricity', 6000, {}], ['family', 6000, { rollover: true }], ['rent', 35000, {}], ['education', 10000, {}]] as const) step(today, 'budget.set', { category_id: '@expense.' + c, amount: String(n), from: first(2), ...x })
  step(today, 'budget.set', { category_id: '@expense.insurance', amount: '30000', period: 'year' }); step(today, 'prefs.save', { passive_target: '100000' })
  step(first(12), 'property.save', { asset_id: '$rooms', units: '4', occupied: '3', monthly_rent: '12000', rent_day: '5', from: first(12) }); step(today, 'tenant.save', { asset_id: '$rooms', name: 'Faith Njeri', unit: 'Room 1', rent: '4000', start_date: first(12) }); step(today, 'tenant.save', { asset_id: '$rooms', name: 'Samuel Kipkoech', unit: 'Room 2', rent: '4000', start_date: first(9) })
  step(today, 'plan.save', { section: 'independence', value: { lifestyle: 100000, low: 7, rate: 10, high: 12, inflation: 6, withdrawal: 4, raise: 5 } }); step(today, 'plan.save', { section: 'emergency', value: { amount: 300000 } }); step(today, 'plan.save', { section: 'benchmarks', value: [{ name: 'Made-up savings rate', rate: 9 }] })
  step(today, 'plan.save', { section: 'allocation', value: { map: { '$deposits': 'SACCO', '$shares': 'SACCO', '$safety': 'Cash reserves' }, targets: [{ name: 'Money Market Fund', pct: 25 }, { name: 'SACCO', pct: 20 }, { name: 'Real estate', pct: 20 }, { name: 'Treasury bonds', pct: 15 }, { name: 'Stocks and shares', pct: 10 }, { name: 'Cash reserves', pct: 5 }, { name: 'Chama', pct: 5 }], maxShare: 40, drift: 10 } })
  const plan = (name: string, monthly: number, rate: number) => step(today, 'scenario.save', { name, inputs: { start: 2500000, monthly, rate, compounding: 12, inflation: 6, years: 15 } }); plan('Steady', 65000, 9); plan('Add 20,000 more', 85000, 9)
  const goal = (name: string, kind: string, target: string, start: string, target_date: string, x: Json = {}) => step(today, 'goal.create', { name, kind, target_amount: target, start_date: start, target_date, ...x })
  goal('Reach KES 5 million net worth', 'net_worth', '5000000', S, add(today, 420), { icon: 'growth', priority: 'high' }); goal('Build an emergency fund', 'linked', '300000', S, add(today, 300), { icon: 'shield', links: ['$safety'], monthly_target: '10000' })
  goal('Buy land', 'linked', '1500000', S, add(today, 900), { icon: 'land', links: ['$mmf', '$stocks'], expected_return: '9', monthly_target: '45000' }); goal('Clear all debts', 'debt_free', '', S, add(today, 1100), { icon: 'flag' })
  const often = (type: string, title: string, start_date: string, payload: Json, x: Json = {}) => step(today, 'schedule.create', { type, title, start_date, unit: 'month', every: '1', payload, ...x })
  often('income', 'Salary', first(-1), { account_id: '$bank', category_id: '@income.salary', amount: '185000' }); often('expense', 'Rent', add(first(-1), 1), { account_id: '$bank', category_id: '@expense.rent', amount: '35000' }, { remind_days: '3' }); often('contribution', 'Money market top-up', add(first(-1), 2), { investment_id: '$mmf', account_id: '$bank', amount: '40000' })
  often('expense', 'Home internet', add(today, 4), { account_id: '$mpesa', category_id: '@expense.internet', amount: '3000' }); often('earning', 'Treasury bond coupon', add(today, 75), { investment_id: '$bonds', category: 'income.coupon', destination: 'retained', amount: '10000' }, { every: '6' }); often('reminder', 'Renew car insurance', add(today, 9), {}, { unit: 'once', remind_days: '14' })
  return steps.map((s, i) => ({ ...s, i })).sort((a, b) => a.date.localeCompare(b.date) || a.i - b.i)
}
export async function seedDemo(act: Act, today: string, categories: { id: string; code: string | null }[], progress: (share: number) => void = () => {}) {
  await act('profile.setup', { display_name: 'Wanjiru', onboarded: true, net_worth_target: '5000000' })
  const ids: Record<string, string> = {}, steps = demoSteps(today)
  const fill = (v: any): any => { if (Array.isArray(v)) return v.map(fill); if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k[0] === '$' ? fill(k) : k, fill(x)])); if (typeof v !== 'string' || !/^[$@]/.test(v)) return v; const id = v[0] === '$' ? ids[v.slice(1)] : categories.find(c => c.code === v.slice(1))?.id; if (!id) throw new Error('Demo data refers to something missing: ' + v); return id }
  for (const [n, s] of steps.entries()) { const r = await act(s.action, Object.fromEntries(Object.entries(s.p).map(([k, v]) => [k, fill(v)]))); if (s.key) ids[s.key] = r.id; if (n % 12 === 0) progress(n / steps.length) }
}
