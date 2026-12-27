import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { FileUp, Paperclip, ClipboardList, LifeBuoy, Lightbulb, Sunrise, Telescope, ArrowLeftRight, ArrowUpFromLine, Banknote, Bell, CalendarDays, ChartLine, FileText, ReceiptText, Repeat, Target, Gauge, Eye, Building2, Landmark, HandHelping, EyeOff, HandCoins, Home, LogOut, MoreHorizontal, PanelLeftClose, PanelLeftOpen, PiggyBank, Plus, RefreshCw, Scale, Settings, ShoppingBag, Sprout, TrendingUp, Undo2, Wallet } from 'lucide-react'
import { useApp } from '../lib/app'
import { Dialog } from './ui'
import { useForms } from './FormHost'
import { OfflineBar, OfflineEntry, useOfflineSync, useOnline, useVault } from './Offline'
import { useAutoRecord, useNotices, usePopups } from '../lib/notify'

const groups = [['', [['/', 'Home', Home], ['/transactions', 'Transactions', ArrowLeftRight], ['/calendar', 'Calendar', CalendarDays]]], ['What you have', [['/accounts', 'Accounts', Wallet], ['/investments', 'Investments', TrendingUp], ['/assets', 'Assets', Building2], ['/lent', 'Money lent', HandCoins], ['/borrowed', 'Money borrowed', Landmark]]], ['Month to month', [['/income', 'Income', Banknote], ['/spending', 'Spending', ReceiptText]]], ['Planning ahead', [['/goals', 'Goals', Target], ['/emergency', 'Emergency fund', LifeBuoy], ['/projections', 'Projections', Telescope], ['/independence', 'Independence', Sunrise]]], ['Looking back', [['/insights', 'Insights', Lightbulb], ['/review', 'Monthly review', ClipboardList], ['/history', 'Net worth history', ChartLine], ['/reports', 'Reports', FileText]]], ['Files', [['/documents', 'Documents', Paperclip], ['/import', 'Import', FileUp]]], ['', [['/settings', 'Settings', Settings]]]] as [string, [string, string, typeof Home][]][]
const actions: { group: string; items: [string, string, typeof Home, Record<string, unknown>?][] }[] = [
  { group: 'Everyday', items: [['expense', 'Add expense', ShoppingBag], ['income', 'Add income', Banknote], ['transfer', 'Transfer money', ArrowLeftRight]] },
  { group: 'Investments', items: [['addMoney', 'Add money', PiggyBank], ['earning', 'Record interest', Sprout, { category: 'income.interest' }], ['earning', 'Record dividend', Sprout, { category: 'income.dividend', destination: 'account' }], ['valuation', 'Update value', RefreshCw], ['invWithdraw', 'Withdraw', ArrowUpFromLine], ['investment', 'New investment', TrendingUp]] },
  { group: 'Money lent', items: [['lend', 'Lend money', HandCoins], ['repay', 'Record money returned', Undo2]] },
  { group: 'Money borrowed', items: [['borrow', 'Borrow money', Landmark], ['payDebt', 'Repay a debt', HandHelping]] },
  { group: 'Assets', items: [['asset', 'Add asset', Building2], ['assetValue', 'Update asset value', RefreshCw]] },
  { group: 'Planning', items: [['budget', 'Set a budget', Gauge], ['goal', 'Add a goal', Target], ['schedule', 'Repeating item', Repeat], ['schedule', 'Add a reminder', Bell, { type: 'reminder', freq: 'once:1' }]] },
  { group: 'Accounts', items: [['account', 'New account', Wallet], ['reconcile', 'Correct a balance', Scale]] },
]
export function QuickActions({ close }: { close(): void }) {
  const open = useForms()
  return <Dialog title="What would you like to record?" onClose={close}><div className="space-y-4 overflow-y-auto px-5 pt-4 pb-6">{actions.map(g => <div key={g.group}><h3 className="mb-1.5 text-sm font-semibold text-muted">{g.group}</h3><div className="grid grid-cols-2 gap-2">{g.items.map(([k, label, Icon, args]) =>
    <button key={label} type="button" onClick={() => { close(); open(k, args) }} className="flex min-h-13 items-center gap-2.5 rounded-xl border border-line px-3 text-left font-semibold leading-tight hover:bg-sunk"><Icon size={19} className="shrink-0 text-brand" />{label}</button>)}</div></div>)}</div></Dialog>
}
export function Layout() {
  const { hidden, toggleHidden, boot, signOut, backend } = useApp(), [quick, setQuick] = useState(false), [menu, setMenu] = useState(false), [slim, setSlim] = useState(() => localStorage.getItem('pt-slim') === '1'), loc = useLocation(), go = useNavigate(), leave = { cloud: 'Sign out', preview: 'Leave preview', demo: 'Leave demo' }[backend.mode]
  const notices = useNotices(), unread = notices.list?.filter(n => !n.read).length ?? 0
  const online = useOnline(), kept = useVault(), offline = !online && backend.mode === 'cloud'; useOfflineSync()
  useAutoRecord(); usePopups(notices.list)
  useEffect(() => { document.querySelector('aside [aria-current=page]')?.scrollIntoView({ block: 'nearest' }); scrollTo(0, 0); setMenu(false) }, [loc.pathname])
  const item = 'flex min-h-10 items-center gap-3 rounded-[10px] px-3 font-semibold', tab = 'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11.5px] font-semibold'
  const Tab = ({ to, label, icon: Icon }: { to: string; label: string; icon: typeof Home }) => <NavLink to={to} end={to === '/'} className={({ isActive }) => `${tab} ${isActive ? 'text-brand' : 'text-muted'}`}><Icon size={22} />{label}</NavLink>
  const eye = <button type="button" aria-pressed={hidden} aria-label={hidden ? 'Show amounts' : 'Hide amounts'} title={hidden ? 'Show amounts' : 'Hide amounts'} onClick={toggleHidden} className="grid size-11 place-items-center rounded-[10px] border border-line bg-panel hover:bg-sunk">{hidden ? <EyeOff size={20} /> : <Eye size={20} />}</button>
  return <div className="flex min-h-dvh">
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-panel focus:p-3">Skip to content</a>
    <aside className={`sticky top-0 hidden h-dvh shrink-0 flex-col bg-navy px-3 py-5 text-slate-300 lg:flex print:hidden dark:border-r dark:border-line ${slim ? 'w-[76px]' : 'w-60'}`}>
      <div className="mb-5 flex items-center gap-3 px-1.5 text-lg font-extrabold text-white"><img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="size-10 rounded-xl ring-1 ring-white/20" />{!slim && 'PesaTrack'}</div>
      <nav aria-label="Main" className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1 [scrollbar-color:rgb(255_255_255/0.22)_transparent] [scrollbar-width:thin]">{groups.map(([title, items], n) => <div key={n} className={n ? (slim ? 'mt-2 border-t border-white/10 pt-2' : 'mt-3') : ''}>{title && !slim && <h2 className="px-3 pb-1 text-xs font-semibold text-slate-400">{title}</h2>}{items.map(([to, label, Icon]) => <NavLink key={to} to={to} end={to === '/'} title={slim ? label : undefined} aria-label={label} className={({ isActive }) => `${item} ${isActive ? 'bg-white/12 text-white' : 'hover:bg-white/7'}`}><Icon size={20} className="shrink-0" />{!slim && label}</NavLink>)}</div>)}</nav>
      <button type="button" className={`${item} hover:bg-white/7`} aria-label={slim ? 'Expand menu' : 'Collapse menu'} onClick={() => setSlim(s => { localStorage.setItem('pt-slim', s ? '0' : '1'); return !s })}>{slim ? <PanelLeftOpen size={20} /> : <><PanelLeftClose size={20} />Collapse</>}</button>
      <button type="button" className={`${item} hover:bg-white/7`} aria-label={leave} onClick={() => signOut()}><LogOut size={20} className="shrink-0" />{!slim && (leave)}</button>
    </aside>
    <div className="min-w-0 flex-1">
      {backend.mode === 'demo' && <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-warn-soft px-4 py-2 print:hidden text-sm font-semibold text-warn"><span>Demo with made-up figures. Your own records are not touched.</span><button type="button" onClick={() => signOut()} className="min-h-9 rounded-lg border border-current px-3">Leave demo</button></div>}
      {backend.mode === 'preview' && <p className="print:hidden bg-warn-soft px-4 py-2 text-center text-sm font-semibold text-warn">On-device preview. Not encrypted, so use made-up figures.</p>}
      {backend.mode === 'cloud' && <OfflineBar />}
      <div className="mx-auto max-w-6xl px-4 pt-4 pb-32 print:max-w-none print:p-0 sm:px-6 lg:px-8 lg:pt-6 lg:pb-14">
        <div className="mb-5 flex items-center justify-between gap-3 print:hidden"><div className="flex items-center gap-2.5 font-extrabold lg:hidden"><img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="size-9 rounded-lg" />PesaTrack</div><span className="hidden text-muted lg:block">{new Date(boot.today + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
          <div className="flex gap-2"><button type="button" onClick={() => go('/notifications')} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} title="Notifications" className="relative grid size-11 place-items-center rounded-[10px] border border-line bg-panel hover:bg-sunk"><Bell size={20} />{unread > 0 && <span aria-hidden className="absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-neg px-1 text-xs font-bold text-white dark:text-navy">{unread > 99 ? '99+' : unread}</span>}</button>{eye}<button type="button" onClick={() => setQuick(true)} className="hidden min-h-11 items-center gap-2 rounded-[10px] bg-brand px-4 font-semibold text-brand-ink hover:brightness-110 lg:inline-flex"><Plus size={19} />Add transaction</button></div></div>
        <main id="main"><Outlet /></main>
      </div>
    </div>
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel px-1 pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
      <Tab to="/" label="Home" icon={Home} /><Tab to="/investments" label="Investments" icon={TrendingUp} />
      <button type="button" aria-label="Add transaction" onClick={() => setQuick(true)} className="mx-1 -mt-5 grid size-15 shrink-0 place-items-center rounded-full border-4 border-bg bg-brand text-brand-ink"><Plus size={28} /></button>
      <Tab to="/lent" label="Money lent" icon={HandCoins} /><button type="button" onClick={() => setMenu(true)} className={`${tab} text-muted`}><MoreHorizontal size={22} />More</button>
    </nav>
    {quick && (offline && kept.on ? <OfflineEntry close={() => setQuick(false)} /> : <QuickActions close={() => setQuick(false)} />)}
    {menu && <Dialog title="More" onClose={() => setMenu(false)}><div className="overflow-y-auto p-3 pb-6">{groups.flatMap(g => g[1]).filter(n => !['/', '/investments', '/lent'].includes(n[0])).map(([to, label, Icon]) => <button key={to} type="button" onClick={() => { setMenu(false); go(to) }} className={`${item} w-full hover:bg-sunk`}><Icon size={20} />{label}</button>)}<button type="button" onClick={() => signOut()} className={`${item} w-full hover:bg-sunk`}><LogOut size={20} />{leave}</button></div></Dialog>}
  </div>
}
export const Row = ({ children, onClick, label }: { children: ReactNode; onClick(): void; label?: string }) => <button type="button" aria-label={label} onClick={onClick} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-sunk">{children}</button>
