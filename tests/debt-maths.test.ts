import { describe, expect, test } from 'vitest'
import { nextPayment, payoff, schedule, splitPayment } from '../src/lib/debt'
import { D } from '../src/lib/money'
import type { Debt } from '../src/lib/types'
const debt = (x: Partial<Debt>): Debt => ({ id: 'a', lender: 'A', state: 'open', owed: '12000', interest_due: '0', interest_type: 'none', interest_value: '0', frequency: 'monthly', installment: '1000', first_payment: '2026-01-31', date_borrowed: '2026-01-01', last_paid: null, due: null, fx: '1', ...x }) as Debt

describe('repayment maths', () => {
  test('month ends do not drift, and one payment moves the next date on by one', () => {
    expect(schedule(debt({})).lines.slice(0, 3).map(l => l.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31'])
    expect(nextPayment(debt({ last_paid: '2026-01-29' }))!.date).toBe('2026-02-28'); expect(nextPayment(debt({ last_paid: '2026-02-03' }))!.date).toBe('2026-02-28')
  })
  test('reducing balance matches a hand calculation and ends at exactly zero', () => {
    const s = schedule(debt({ owed: '3000', installment: '1020', interest_type: 'percent_month', interest_value: '1' }))
    expect(s.lines.map(l => [l.interest, l.principal, l.left].map(String))).toEqual([['30', '990', '2010'], ['20.1', '999.9', '1010.1'], ['10.1', '1009.9', '0.2'], ['0', '0.2', '0']])
  })
  test('fixed interest is spread over the instalments and nothing is lost to rounding', () => {
    const s = schedule(debt({ owed: '10000', interest_due: '1000', interest_type: 'fixed', installment: '3000' }))
    expect(s.clears).toBe(true); expect(s.lines.length).toBe(4); expect(s.lines.reduce((a, l) => a.plus(l.interest), D(0)).toString()).toBe('1000'); expect(s.lines.reduce((a, l) => a.plus(l.payment), D(0)).toString()).toBe('11000')
  })
  test('an instalment below the interest is reported, not looped', () => { const s = schedule(debt({ owed: '100000', interest_type: 'percent_month', interest_value: '5' })); expect([s.clears, s.lines.length]).toEqual([false, 0]) })
  test('a payment always splits into parts that add up to it', () => { for (const a of ['1', '333.33', '5000', '13000']) for (const t of ['fixed', 'percent_year']) { const s = splitPayment(debt({ interest_type: t, interest_value: '10' }), a, D(12000), D(1000)); expect(s.principal.plus(s.interest).toString()).toBe(D(a).toString()) } })
  test('avalanche never costs more than snowball; snowball clears the smallest first; order is respected', () => {
    const ds = [debt({ id: 'big', lender: 'big', owed: '50000', installment: '2000', interest_type: 'percent_month', interest_value: '3' }), debt({ id: 'small', lender: 'small', owed: '8000', installment: '500' }), debt({ id: 'mid', lender: 'mid', owed: '20000', installment: '1000', interest_type: 'percent_month', interest_value: '1' })]
    const run = (m: any, o: string[] = []) => payoff(ds, '5000', m, o, '2026-01-01'), a = run('avalanche'), s = run('snowball'), c = run('custom', ['mid', 'small', 'big'])
    expect([a.first, s.first, c.first]).toEqual(['big', 'small', 'mid']); expect(a.interest.lt(s.interest)).toBe(true); expect(s.steps[0].id).toBe('small'); expect(a.clears && s.clears && c.clears).toBe(true)
    expect(payoff([debt({ frequency: 'once', installment: null })], 0, 'snowball', [], '2026-01-01').clears).toBe(false)
  })
})
