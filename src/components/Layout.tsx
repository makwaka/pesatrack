import { useEffect, useState, type ReactNode } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { ArrowLeft, ArrowLeftRight, ArrowUpFromLine, Banknote, Bell, Building2, Eye, EyeOff, Gauge, HandCoins, HandHelping, Home, Landmark, LayoutGrid, LogOut, PanelLeftClose, PanelLeftOpen, PiggyBank, Plus, ReceiptText, RefreshCw, Repeat, Scale, Settings, ShoppingBag, Sprout, Target, TrendingUp, Undo2, Wallet } from 'lucide-react'
import { useApp } from '../lib/app'
import { Dialog } from './ui'
import { moreGroups } from '../pages/More'
import { useForms } from './FormHost'
import { OfflineBar, OfflineEntry, useOfflineSync, useOnline, useVault } from './Offline'
import { useAutoRecord, useNotices, usePopups } from '../lib/notify'

/** The menu holds what is used most. Everything else is one step away, under More. The last list says which other pages light an item up. */
const menu: [string, string, typeof Home, string[]?][] = [['/', 'Home', Home], ['/accounts', 'Accounts', Wallet], ['/investments', 'Investments', TrendingUp], ['/lent', 'Loans', HandCoins, ['/borrowed', '/people']], ['/spending', 'Spending and bills', ReceiptText], ['/income', 'Income', Banknote], ['/more', 'More', LayoutGrid, moreGroups.flatMap(g => g[1].map(x => x[0]))], ['/settings', 'Settings', Settings]]
const inside = (path: string, [to, , , also = []]: (typeof menu)[number]) => to === '/' ? path === '/' : [to, ...also].some(x => path === x || path.startsWith(x + '/'))
const actions: { group: string; items: [string, string, typeof Home, Record<string, unknown>?][] }[] = [
  { group: 'Everyday', items: [['spending', 'Add spending', ShoppingBag], ['income', 'Add income', Banknote], ['transfer', 'Transfer money', ArrowLeftRight], ['spending', 'Add a bill to pay', ReceiptText, { status: 'due', repeat: 'month:1' }]] },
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
  const { hidden, toggleHidden, boot, signOut, backend } = useApp(), [quick, setQuick] = useState(false), [slim, setSlim] = useState(() => localStorage.getItem('pt-slim') === '1'), loc = useLocation(), go = useNavigate(), leave = { cloud: 'Sign out', preview: 'Leave preview', demo: 'Leave demo' }[backend.mode]
  const notices = useNotices(), unread = notices.list?.filter(n => !n.read).length ?? 0
  const online = useOnline(), kept = useVault(), offline = !online && backend.mode === 'cloud'; useOfflineSync()
  useAutoRecord(); usePopups(notices.list)
  useEffect(() => { document.querySelector('aside [aria-current=page]')?.scrollIntoView({ block: 'nearest' }); scrollTo(0, 0) }, [loc.pathname])
  // back to the last page seen here. After opening a link or reloading there may be none, so go up a level instead
  const back = () => { const up = loc.pathname.split('/').slice(1, -1); if ((history.state?.idx ?? 0) > 0) go(-1); else go(up.length ? up[0] === 'people' ? '/lent' : '/' + up.join('/') : '/', { replace: true }) }
  const item = 'flex min-h-10 items-center gap-3 rounded-lg px-3 font-semibold', tab = 'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11.5px] font-semibold'
  const Tab = ({ to }: { to: string }) => { const m = menu.find(x => x[0] === to)!, [, label, Icon] = m, on = inside(loc.pathname, m) || (to === '/more' && !['/', '/spending', '/investments', '/notifications'].some(x => x === '/' ? loc.pathname === x : loc.pathname.startsWith(x))); return <Link to={to} aria-current={on ? 'page' : undefined} className={`${tab} ${on ? 'text-brand' : 'text-muted'}`}><Icon size={22} />{label.split(' ')[0]}</Link> }
  const eye = <button type="button" aria-pressed={hidden} aria-label={hidden ? 'Show amounts' : 'Hide amounts'} title={hidden ? 'Show amounts' : 'Hide amounts'} onClick={toggleHidden} className="grid size-11 place-items-center rounded-lg text-muted hover:bg-sunk hover:text-ink">{hidden ? <EyeOff size={20} /> : <Eye size={20} />}</button>
  return <div className="flex min-h-dvh">
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-panel focus:p-3">Skip to content</a>
    <aside className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-line bg-panel px-3 py-4 text-muted lg:flex print:hidden ${slim ? 'w-[76px]' : 'w-56'}`}>
      <div className="mb-5 flex items-center gap-3 px-1.5 text-lg font-extrabold text-ink"><img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="size-9 rounded-lg" />{!slim && 'PesaTrack'}</div>
      <nav aria-label="Main" className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1 [scrollbar-width:thin]">{menu.map(m => { const [to, label, Icon] = m, on = inside(loc.pathname, m); return <Link key={to} to={to} title={slim ? label : undefined} aria-label={label} aria-current={on ? 'page' : undefined} className={`${item} ${on ? 'bg-brand-soft text-brand' : 'hover:bg-sunk hover:text-ink'}`}><Icon size={20} className="shrink-0" />{!slim && label}</Link> })}</nav>
      <button type="button" className={`${item} hover:bg-sunk hover:text-ink`} aria-label={slim ? 'Expand menu' : 'Collapse menu'} onClick={() => setSlim(s => { localStorage.setItem('pt-slim', s ? '0' : '1'); return !s })}>{slim ? <PanelLeftOpen size={20} /> : <><PanelLeftClose size={20} />Collapse</>}</button>
      <button type="button" className={`${item} hover:bg-sunk hover:text-ink`} aria-label={leave} onClick={() => signOut()}><LogOut size={20} className="shrink-0" />{!slim && (leave)}</button>
    </aside>
    <div className="min-w-0 flex-1">
      {backend.mode === 'demo' && <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-warn-soft px-4 py-2 print:hidden text-sm font-semibold text-warn"><span>Demo with made-up figures. Your own records are not touched.</span><button type="button" onClick={() => signOut()} className="min-h-9 rounded-lg border border-current px-3">Leave demo</button></div>}
      {backend.mode === 'preview' && <p className="print:hidden bg-warn-soft px-4 py-2 text-center text-sm font-semibold text-warn">On-device preview. Not encrypted, so use made-up figures.</p>}
      {backend.mode === 'cloud' && <OfflineBar />}
      <div className="mx-auto max-w-6xl px-4 pt-3 pb-32 print:max-w-none print:p-0 sm:px-6 lg:px-8 lg:pt-5 lg:pb-12">
        <div className="mb-4 flex items-center justify-between gap-3 print:hidden"><div className="flex min-w-0 items-center gap-3">{loc.pathname !== '/' && <button type="button" aria-label="Back" title="Back" onClick={back} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-sunk hover:text-ink"><ArrowLeft size={20} /></button>}<div className="flex items-center gap-2.5 font-extrabold lg:hidden"><img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="size-9 rounded-lg" />PesaTrack</div><span className="hidden text-muted lg:block">{new Date(boot.today + 'T12:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span></div>
          <div className="flex gap-2"><button type="button" onClick={() => go('/notifications')} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} title="Notifications" className="relative grid size-11 place-items-center rounded-lg text-muted hover:bg-sunk hover:text-ink"><Bell size={20} />{unread > 0 && <span aria-hidden className="absolute top-0 right-0 grid h-5 min-w-5 place-items-center rounded-full bg-neg px-1 text-xs font-bold text-white dark:text-bg">{unread > 99 ? '99+' : unread}</span>}</button>{eye}<button type="button" onClick={() => setQuick(true)} className="hidden min-h-11 items-center gap-2 rounded-lg bg-brand px-4 font-semibold text-brand-ink hover:brightness-110 lg:inline-flex"><Plus size={19} />Add transaction</button></div></div>
        <main id="main"><Outlet /></main>
      </div>
    </div>
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel px-1 pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
      <Tab to="/" /><Tab to="/spending" />
      <button type="button" aria-label="Add transaction" onClick={() => setQuick(true)} className="mx-1 -mt-5 grid size-15 shrink-0 place-items-center rounded-full border-4 border-bg bg-brand text-brand-ink"><Plus size={28} /></button>
      <Tab to="/investments" /><Tab to="/more" />
    </nav>
    {quick && (offline && kept.on ? <OfflineEntry close={() => setQuick(false)} /> : <QuickActions close={() => setQuick(false)} />)}
  </div>
}
export const Row = ({ children, onClick, label }: { children: ReactNode; onClick(): void; label?: string }) => <button type="button" aria-label={label} onClick={onClick} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-sunk">{children}</button>
