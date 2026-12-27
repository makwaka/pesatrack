import { differenceInCalendarDays, format, parseISO } from 'date-fns'
import type { Loan, Txn } from './types'
export const day = (d: string | null | undefined) => d ? format(parseISO(d), 'd MMM yyyy') : ''
export const dayShort = (d: string) => format(parseISO(d), 'd MMM')
export const stamp = (d: string) => format(parseISO(d), 'd MMM yyyy, HH:mm')
export const daysBetween = (a: string, b: string) => differenceInCalendarDays(parseISO(b), parseISO(a))
const n = (x: number, w: string) => `${x} ${w}${x === 1 ? '' : 's'}`
export function countdown(l: Loan) {
  if (l.state === 'repaid') return l.settled_on ? `Settled ${day(l.settled_on)}` : 'Settled'
  if (l.state === 'written_off') return 'Written off'
  if (l.state === 'cancelled') return 'Reversed'
  if (l.days === null) return 'No repayment date agreed'
  if (l.days === 0) return 'Due today'
  if (l.days === 1) return 'Due tomorrow'
  return l.days > 0 ? `Due in ${l.days} days` : `${n(-l.days, 'day')} overdue`
}
export const typeLabel: Record<string, string> = {
  opening: 'Opening balance', deposit: 'Deposit', withdrawal: 'Withdrawal', transfer: 'Transfer', income: 'Income', expense: 'Expense', reconcile: 'Balance correction', valuation: 'Value update',
  contribution: 'Investment contribution', earning: 'Investment earnings', inv_withdraw: 'Investment withdrawal', inv_transfer: 'Move between investments', inv_fee: 'Investment fee', inv_tax: 'Investment tax', inv_close: 'Investment closed',
  loan_disburse: 'Money lent', loan_repay: 'Money returned', loan_writeoff: 'Loan written off', loan_recover: 'Write-off recovered', loan_waive: 'Interest waived', debt_draw: 'Money borrowed', debt_repay: 'Debt repayment', debt_charge: 'Debt charge', asset_buy: 'Asset purchase', asset_sell: 'Asset sold',
}
export function txnTitle(t: Txn) {
  if (t.description) return t.description
  const s = t.subject ?? ''
  switch (t.type) {
    case 'income': return t.from_name ?? 'Income'
    case 'expense': return t.to_name ?? 'Expense'
    case 'transfer': return `${t.from_name} to ${t.to_name}`
    case 'inv_transfer': return `${t.from_name} to ${t.to_name}`
    case 'contribution': return `Added to ${s}`
    case 'earning': return `${t.from_name}: ${s}`
    case 'inv_withdraw': return `Withdrawn from ${s}`
    case 'loan_disburse': return `Lent to ${s}`
    case 'debt_draw': return `Borrowed from ${s}`
    case 'debt_repay': return `Paid to ${s}`
    case 'asset_buy': return `Bought: ${s}`
    case 'asset_sell': return `Sold: ${s}`
    case 'loan_repay': return `Returned by ${s}`
    default: return `${typeLabel[t.type] ?? t.type}: ${s}`
  }
}
/** How the change reads for net worth: money moving between your own things is neutral. */
export const tone = (t: Txn): 'in' | 'out' | 'move' => ['income', 'earning', 'deposit', 'loan_recover'].includes(t.type) ? 'in' : ['expense', 'withdrawal', 'inv_fee', 'inv_tax', 'loan_writeoff', 'debt_charge'].includes(t.type) ? 'out'
  : ['valuation', 'reconcile'].includes(t.type) ? (Number(t.amount) < 0 ? 'out' : 'in') : 'move'
export const accountCategories = ['Physical cash', 'M-Pesa', 'Airtel Money', 'Bank current account', 'Bank savings account', 'Digital wallet', 'Emergency savings', 'Foreign currency account', 'Business cash account', 'Other account']
export const investmentCategories = ['Money Market Fund', 'SACCO deposits', 'SACCO shares', 'SACCO non-withdrawable deposits', 'Treasury bills', 'Treasury bonds', 'Infrastructure bonds', 'Fixed deposit', 'Bank savings', 'Stocks and shares', 'Unit trust', 'Mutual fund', 'Exchange-traded fund', 'Cryptocurrency', 'Real estate', 'Rental property', 'Land', 'Business investment', 'Retirement benefits', 'Pension fund', 'Chama', 'Investment group', 'Agricultural investment', 'Livestock investment', 'Gold and precious metals', 'Private lending', 'Other investments']
export const loanPurposes = ['Personal emergency', 'Medical expenses', 'School fees', 'Rent', 'Business capital', 'Business stock', 'Transport', 'Family assistance', 'Household expenses', 'Vehicle repairs', 'Investment', 'Other']
export const relationships = ['Family', 'Friend', 'Colleague', 'Neighbour', 'Business', 'Chama member', 'Other']
export const paymentMethods = ['M-Pesa', 'Airtel Money', 'Bank transfer', 'Cash', 'Cheque', 'Other']
export const currencies = ['KES', 'USD', 'EUR', 'GBP', 'UGX', 'TZS', 'RWF', 'AED', 'ZAR', 'ETB', 'NGN', 'GHS', 'INR', 'CNY', 'JPY', 'CHF', 'CAD', 'AUD']
export const debtCategories = ['Personal loan', 'Borrowed from a friend', 'Borrowed from family', 'SACCO loan', 'Bank loan', 'Mortgage', 'Vehicle loan', 'Business loan', 'Mobile loan', 'Credit card', 'Overdraft', 'Hire purchase', 'Other debts']
export const assetCategories = ['Residential property', 'Commercial property', 'Rental property', 'Land', 'Vehicle', 'Motorcycle', 'Business ownership', 'Equipment', 'Agricultural asset', 'Livestock', 'Personal valuables', 'Electronics', 'Furniture', 'Precious metals', 'Other assets']
export const zones = [...new Set(['Africa/Nairobi', ...Intl.supportedValuesOf('timeZone')])].map(z => ({ value: z, label: z.replaceAll('_', ' ') }))
export const loanTabs: [string, string][] = [['/lent', 'Money lent'], ['/borrowed', 'Money borrowed']]
