import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Backend } from './backend'
import type { Bootstrap, Json } from './types'

interface Ctx { backend: Backend; boot: Bootstrap; hidden: boolean; toggleHidden(): void; signOut(everywhere?: boolean): Promise<void>; openDemo?(): void; email: string | null; toast(m: string, bad?: boolean): void }
const AppCtx = createContext<Ctx | null>(null)
export const useApp = () => { const c = useContext(AppCtx); if (!c) throw new Error('AppCtx'); return c }
export const BackendCtx = createContext<Backend | null>(null)

export function useRead<T>(fn: string, args?: Json, on = true) {
  const b = useContext(BackendCtx)!
  return useQuery<T>({ queryKey: [fn, args ?? {}], queryFn: () => b.read<T>(fn, args), enabled: on, placeholderData: keepPreviousData })
}
export function useAct() {
  const { backend } = useApp(), qc = useQueryClient()
  return useCallback(async (action: string, p: Json) => { const r = await backend.act(action, { client_id: crypto.randomUUID(), ...p }); await qc.invalidateQueries(); return r }, [backend, qc])
}

export function AppProvider({ backend, boot, email, signOut, openDemo, children }: { openDemo?(): void; backend: Backend; boot: Bootstrap; email: string | null; signOut: Ctx['signOut']; children: ReactNode }) {
  const [hidden, setHidden] = useState(() => boot.profile.hide_on_open || localStorage.getItem('pt-hidden') === '1')
  const [toasts, setToasts] = useState<{ id: number; m: string; bad?: boolean }[]>([])
  const toggleHidden = useCallback(() => setHidden(h => { localStorage.setItem('pt-hidden', h ? '0' : '1'); return !h }), [])
  const toast = useCallback((m: string, bad?: boolean) => {
    const id = Date.now() + Math.random(); setToasts(t => [...t, { id, m, bad }]); setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), bad ? 7000 : 3500)
  }, [])
  const theme = boot.profile.theme
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const set = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && mq.matches))
    set(); mq.addEventListener('change', set); return () => mq.removeEventListener('change', set)
  }, [theme])
  const value = useMemo(() => ({ backend, boot, hidden, toggleHidden, signOut, openDemo, email, toast }), [backend, boot, hidden, toggleHidden, signOut, openDemo, email, toast])
  return <AppCtx.Provider value={value}>{children}
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-8">
      {toasts.map(t => <div key={t.id} className={`max-w-md rounded-xl px-4 py-3 text-sm font-medium shadow-lg ${t.bad ? 'bg-neg-soft text-neg' : 'bg-navy text-white dark:bg-ink dark:text-bg'}`}>{t.m}</div>)}
    </div>
  </AppCtx.Provider>
}
