import { addDays, addMonths, format, parseISO, startOfMonth, startOfYear, subDays } from 'date-fns'
import { day } from './labels'

const iso = (d: Date) => format(d, 'yyyy-MM-dd')
export type RangeId = 'today' | '7d' | 'month' | 'lastMonth' | '3m' | '6m' | 'year' | '12m' | 'all' | 'custom'
export const ranges: [RangeId, string][] = [['today', 'Today'], ['7d', 'Last 7 days'], ['month', 'This month'], ['lastMonth', 'Last month'], ['3m', 'Last 3 months'], ['6m', 'Last 6 months'], ['year', 'This year to date'], ['12m', 'Last 12 months'], ['all', 'All time'], ['custom', 'Custom dates']]
export interface Period { id: RangeId; from: string; to: string; label: string; monthsFrom: string; lineFrom: string }
/** Monthly charts always cover at least 12 months, so a short period still has something to compare with. */
export function period(id: RangeId, today: string, first: string | null, custom: { from: string; to: string }): Period {
  const t = parseISO(today), start = first && first < today ? first : today
  let from = today, to = today, label = ranges.find(r => r[0] === id)![1].toLowerCase()
  if (id === '7d') from = iso(subDays(t, 6))
  if (id === 'month') from = iso(startOfMonth(t))
  if (id === 'lastMonth') { from = iso(startOfMonth(addMonths(t, -1))); to = iso(subDays(startOfMonth(t), 1)) }
  if (id === '3m') from = iso(addDays(addMonths(t, -3), 1))
  if (id === '6m') from = iso(addDays(addMonths(t, -6), 1))
  if (id === 'year') { from = iso(startOfYear(t)); label = 'this year' }
  if (id === '12m') from = iso(addDays(addMonths(t, -12), 1))
  if (id === 'all') from = start
  if (id === 'custom') { to = custom.to && custom.to < today ? custom.to : today; from = custom.from && custom.from <= to ? custom.from : to; label = `${day(from)} to ${day(to)}` }
  const yearBack = iso(addMonths(startOfMonth(parseISO(to)), -11)), context = ['month', 'lastMonth', '3m', '6m'].includes(id), eve = iso(subDays(parseISO(from), 1))
  const clamp = (d: string) => d < start && start <= to ? start : d
  return { id, from, to, label, monthsFrom: clamp(from < yearBack ? from : yearBack), lineFrom: clamp(context && yearBack < eve ? yearBack : eve) }
}

export const cardList: [string, string][] = [['assets', 'Total assets'], ['debts', 'Total you owe'], ['investments', 'Investments'], ['cash', 'Cash available'], ['otherAssets', 'Other assets'], ['lent', 'Owed to you'], ['passive', 'Passive income'], ['savings', 'Saved'], ['active', 'Active income'], ['expenses', 'Expenses'], ['contributed', 'Added to investments'], ['capital', 'Capital you have put in'], ['profit', 'Investment profit or loss'], ['bank', 'Bank balances'], ['mpesa', 'M-Pesa balances'], ['interest', 'Interest earned, all time'], ['dividends', 'Dividends received, all time'], ['emergency', 'Emergency fund cover'], ['independence', 'Financial independence']]
export const sectionList: [string, string][] = [['owed', 'Who owes me money?'], ['investments', 'My investments'], ['allocation', 'What you own'], ['incomeExpenses', 'Income and expenses'], ['earnedAdded', 'Investment earnings and money you added'], ['upcoming', 'Coming up'], ['target', 'Net worth target'], ['recent', 'Recent transactions'], ['achievements', 'Milestones and achievements'], ['portfolio', 'Investments by type'], ['contributions', 'Added to investments each month'], ['interestDividends', 'Interest and dividends'], ['assetsDebts', 'What you own and what you owe'], ['debtProgress', 'Debt over time'], ['lentRecovered', 'Money lent and returned'], ['passiveGrowth', 'Passive income each month'], ['maturities', 'Investments maturing'], ['best', 'Best-performing investments'], ['stale', 'Values to update'], ['otherTotals', 'Other ways to count net worth'], ['budgets', 'Budgets this month'], ['goals', 'Goals'], ['insights', 'What stands out']]
export interface Layout { cards: string[]; sections: string[] }
/** The parts net worth is made of, what is due and what was just recorded. The rest can be switched on with Customise. */
export const defaultLayout: Layout = { cards: ['cash', 'investments', 'otherAssets', 'lent', 'debts'], sections: ['upcoming', 'recent'] }
/** Ignores anything unknown, so a saved layout survives later versions of the app. */
export const layoutOf = (saved: any): Layout => { const pick = (xs: unknown, known: [string, string][], d: string[]) => Array.isArray(xs) ? [...new Set(xs)].filter((x): x is string => known.some(k => k[0] === x)) : d; return { cards: pick(saved?.cards, cardList, defaultLayout.cards), sections: pick(saved?.sections, sectionList, defaultLayout.sections) } }
export const steps = [100_000, 250_000, 500_000, 1e6, 2e6, 5e6, 1e7, 2e7, 5e7, 1e8]
