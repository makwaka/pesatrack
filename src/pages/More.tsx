import { Link } from 'react-router'
import { Banknote, Building2, CalendarDays, ChartLine, ClipboardList, FileText, FileUp, HandCoins, LifeBuoy, Lightbulb, LogOut, Paperclip, ArrowLeftRight, Settings, Sunrise, Target, Telescope, Wallet, type LucideIcon } from 'lucide-react'
import { useApp } from '../lib/app'
import { Button, PageHead, Panel } from '../components/ui'

type Item = [to: string, label: string, about: string, icon: LucideIcon]
/** Pages that are not in the main menu. */
export const moreGroups: [string, Item[]][] = [
  ['Your records', [['/transactions', 'Transactions', 'Everything you have recorded', ArrowLeftRight], ['/calendar', 'Calendar', 'What is due and when', CalendarDays], ['/assets', 'Assets', 'Property, vehicles and belongings', Building2]]],
  ['Planning ahead', [['/goals', 'Goals', 'What you are saving towards', Target], ['/emergency', 'Emergency fund', 'How long your savings would last', LifeBuoy], ['/projections', 'Projections', 'Where your money could be later', Telescope], ['/independence', 'Independence', 'When investments could pay your costs', Sunrise]]],
  ['Looking back', [['/history', 'Net worth history', 'How your net worth has changed', ChartLine], ['/review', 'Monthly review', 'How each month went', ClipboardList], ['/insights', 'Insights', 'What stands out in your records', Lightbulb], ['/reports', 'Reports', 'Print or download', FileText]]],
  ['Files', [['/documents', 'Documents', 'Receipts, statements and agreements', Paperclip], ['/import', 'Import', 'Bring in a statement or spreadsheet', FileUp]]],
]
/** In the side menu on a computer, but not in the bar at the bottom of a phone. */
const phone: Item[] = [['/accounts', 'Accounts', 'Bank, M-Pesa and cash', Wallet], ['/income', 'Income', 'Salary and other money in', Banknote], ['/lent', 'Loans', 'Money lent and money borrowed', HandCoins], ['/settings', 'Settings', 'Security, categories and your data', Settings]]

const Group = ({ title, items, className }: { title: string; items: Item[]; className?: string }) => <Panel title={title} className={className}><ul className="-mx-2 divide-y divide-line">{items.map(([to, label, about, Icon]) => <li key={to}><Link to={to} className="flex min-h-14 items-center gap-3 rounded-lg px-2 py-2 hover:bg-sunk"><Icon size={20} className="shrink-0 text-brand" /><span className="min-w-0"><span className="block font-semibold">{label}</span><span className="block text-sm text-muted">{about}</span></span></Link></li>)}</ul></Panel>
export function MorePage() {
  const { signOut, backend } = useApp()
  return <><PageHead title="More" /><div className="grid items-start gap-5 md:grid-cols-2"><Group title="Everyday" items={phone} className="lg:hidden" />{moreGroups.map(([title, items]) => <Group key={title} title={title} items={items} />)}</div>
    <Button className="mt-5 lg:hidden" onClick={() => signOut()}><LogOut size={18} />{{ cloud: 'Sign out', preview: 'Leave preview', demo: 'Leave demo' }[backend.mode]}</Button></>
}
