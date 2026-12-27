import { StrictMode, useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider, useRouteError } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './index.css'
import { cloudBackend, demoBackend, previewAvailable, previewBackend, supabase, type Backend } from './lib/backend'
import { AppProvider, BackendCtx, useRead } from './lib/app'
import type { Bootstrap } from './lib/types'
import { AuthPage } from './pages/Auth'
import { Layout } from './components/Layout'
import { FormHost } from './components/FormHost'
import { Button, Failed, Loading, Progress } from './components/ui'
import { HomePage } from './pages/Home'
import { TransactionsPage } from './pages/Transactions'
import { AccountPage, AccountsPage } from './pages/Accounts'
import { InvestmentPage, InvestmentsPage } from './pages/Investments'
import { LentPage, LoanPage, PersonPage } from './pages/Lent'
import { BorrowedPage, DebtPage } from './pages/Borrowed'
import { AssetPage, AssetsPage } from './pages/Assets'
import { IncomePage, PassivePage } from './pages/Income'
import { SpendingPage } from './pages/Spending'
import { GoalsPage } from './pages/Goals'
import { WorthPage } from './pages/Worth'
import { CalendarPage, RepeatingPage } from './pages/Calendar'
import { NotificationsPage } from './pages/Notifications'
import { ReportsPage } from './pages/Reports'
import { AllocationPage, PerformancePage } from './pages/Performance'
import { PropertyPage } from './pages/Property'
import { IndependencePage } from './pages/Independence'
import { ProjectionsPage } from './pages/Projections'
import { EmergencyPage } from './pages/Emergency'
import { InsightsPage, RatiosPage } from './pages/Insights'
import { ReviewPage } from './pages/Review'
import { WelcomePage } from './pages/Welcome'
import { SettingsPage } from './pages/Settings'

const Oops = () => { const e = useRouteError() as Error; return <Failed error={e instanceof Error ? e : new Error('This page does not exist')} retry={() => location.assign('/')} /> }
const router = createBrowserRouter([{ path: '/welcome', element: <FormHost><WelcomePage /></FormHost>, errorElement: <div className="p-6"><Oops /></div> }, { path: '/', element: <FormHost><Layout /></FormHost>, errorElement: <div className="p-6"><Oops /></div>, children: [
  { index: true, element: <HomePage /> }, { path: 'transactions', element: <TransactionsPage /> }, { path: 'accounts', element: <AccountsPage /> }, { path: 'accounts/:id', element: <AccountPage /> },
  { path: 'investments', element: <InvestmentsPage /> }, { path: 'investments/performance', element: <PerformancePage /> }, { path: 'investments/allocation', element: <AllocationPage /> }, { path: 'investments/:id', element: <InvestmentPage /> }, { path: 'lent', element: <LentPage /> }, { path: 'lent/:id', element: <LoanPage /> }, { path: 'people/:id', element: <PersonPage /> }, { path: 'borrowed', element: <BorrowedPage /> }, { path: 'borrowed/:id', element: <DebtPage /> }, { path: 'assets', element: <AssetsPage /> }, { path: 'assets/property', element: <PropertyPage /> }, { path: 'assets/:id', element: <AssetPage /> }, { path: 'income', element: <IncomePage /> }, { path: 'income/passive', element: <PassivePage /> }, { path: 'spending', element: <SpendingPage /> }, { path: 'goals', element: <GoalsPage /> }, { path: 'history', element: <WorthPage /> }, { path: 'calendar', element: <CalendarPage /> }, { path: 'calendar/repeating', element: <RepeatingPage /> }, { path: 'notifications', element: <NotificationsPage /> }, { path: 'independence', element: <IndependencePage /> }, { path: 'projections', element: <ProjectionsPage /> }, { path: 'emergency', element: <EmergencyPage /> }, { path: 'insights', element: <InsightsPage /> }, { path: 'insights/ratios', element: <RatiosPage /> }, { path: 'review', element: <ReviewPage /> }, { path: 'reports', element: <ReportsPage /> }, { path: 'settings', element: <SettingsPage /> },
] }])
const newCache = () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } })
const qc = newCache()
const IDLE = 30 * 60_000

function Boot({ backend, email, signOut, openDemo }: { openDemo?(): void; backend: Backend; email: string | null; signOut(all?: boolean): Promise<void> }) {
  const b = useRead<Bootstrap>('get_bootstrap')
  if (b.data) return <AppProvider backend={backend} boot={b.data} email={email} signOut={signOut} openDemo={openDemo}><RouterProvider router={router} /></AppProvider>
  return <div className="mx-auto max-w-lg p-8">{b.error ? <><Failed error={b.error} retry={() => b.refetch()} /><Button className="mt-4" onClick={() => signOut()}>Sign out</Button></> : <Loading />}</div>
}
function Root() {
  const [s, setS] = useState<{ backend: Backend; email: string | null; user: string } | null>(null), [wait, setWait] = useState(true), [resetting, setResetting] = useState(false), [err, setErr] = useState('')
  const openPreview = useCallback(async () => { setErr(''); setWait(true); try { const backend = await previewBackend(); localStorage.setItem('pt-preview', '1'); setS({ backend, email: null, user: 'preview' }) } catch (e) { setErr('The preview could not start: ' + (e as Error).message) } setWait(false) }, [])
  useEffect(() => {
    if (previewAvailable && localStorage.getItem('pt-preview') === '1') { openPreview(); return }
    if (!supabase) { setWait(false); return }
    const sb = supabase, backend = cloudBackend(sb)
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setResetting(true)
      if (localStorage.getItem('pt-preview') === '1') return
      if (!session) qc.clear()
      setS(p => session ? (p?.user === session.user.id ? p : { backend, email: session.user.email ?? null, user: session.user.id }) : null); setWait(false)
    })
    return () => data.subscription.unsubscribe()
  }, [openPreview])
  // The demo has its own database and its own cache, so nothing from it can reach real records or the other way round.
  const [demo, setDemo] = useState<{ backend?: Backend; cache?: QueryClient; share: number; error?: string } | null>(null)
  const openDemo = useCallback(async () => {
    setDemo({ share: 0 }); router.navigate('/', { replace: true })
    try { const backend = await demoBackend(share => setDemo({ share })); sessionStorage.setItem('pt-demo', '1'); setDemo({ backend, cache: newCache(), share: 1 }) } catch (e) { sessionStorage.removeItem('pt-demo'); setDemo({ share: 0, error: (e as Error).message }) }
  }, [])
  const leaveDemo = useCallback(async () => { sessionStorage.removeItem('pt-demo'); document.documentElement.classList.remove('dark'); setDemo(null); router.navigate('/', { replace: true }); await demo?.backend?.close?.() }, [demo])
  const resumed = useRef(false)
  useEffect(() => { if (!resumed.current && sessionStorage.getItem('pt-demo') === '1') { resumed.current = true; openDemo() } }, [openDemo])
  const signOut = useCallback(async (all = false) => { if (s?.backend.mode === 'preview') { localStorage.removeItem('pt-preview'); location.assign('/'); return } else await supabase?.auth.signOut({ scope: all ? 'global' : 'local' }); qc.clear(); setS(null); document.documentElement.classList.remove('dark'); history.replaceState(null, '', '/') }, [s])
  useEffect(() => { // sign out after 30 minutes without activity, including time spent asleep
    if (s?.backend.mode !== 'cloud') return
    let last = Date.now(); const touch = () => { if (Date.now() - last > IDLE) signOut(); else last = Date.now() }, ev = ['pointerdown', 'keydown', 'scroll', 'visibilitychange'] as const
    ev.forEach(e => addEventListener(e, touch, { passive: true, capture: true })); const t = setInterval(() => Date.now() - last > IDLE && signOut(), 30_000)
    return () => { ev.forEach(e => removeEventListener(e, touch, { capture: true })); clearInterval(t) }
  }, [s, signOut])
  if (demo) return demo.backend ? <QueryClientProvider client={demo.cache!}><BackendCtx.Provider value={demo.backend} key="demo"><Boot backend={demo.backend} email={null} signOut={leaveDemo} /></BackendCtx.Provider></QueryClientProvider>
    : demo.error ? <div className="mx-auto max-w-lg p-8"><Failed error={new Error('The demo could not start. ' + demo.error)} retry={openDemo} /><Button className="mt-4" onClick={leaveDemo}>Go back</Button></div>
    : <div role="status" className="mx-auto max-w-sm p-8 pt-[30vh]"><p className="mb-1 text-xl font-bold">Preparing the demo</p><p className="mb-4 text-muted">Filling it with 14 months of made-up records.</p><Progress value={5 + demo.share * 95} label="Preparing the demo" /></div>
  if (wait) return <div className="mx-auto max-w-lg p-8"><Loading /></div>
  if (!s || resetting) return <AuthPage key={String(resetting)} resetting={resetting} onReset={() => setResetting(false)} openPreview={openPreview} openDemo={openDemo} previewError={err} />
  return <BackendCtx.Provider value={s.backend} key={s.user}><Boot backend={s.backend} email={s.email} signOut={signOut} openDemo={openDemo} /></BackendCtx.Provider>
}
createRoot(document.getElementById('root')!).render(<StrictMode><QueryClientProvider client={qc}><Root /></QueryClientProvider></StrictMode>)
