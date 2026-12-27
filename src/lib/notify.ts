import { useEffect, useMemo, useRef } from 'react'
import { useAct, useApp, useRead } from './app'
import type { BudgetData, Debt, Goal, Investment, Loan, Schedule, Txn } from './types'
import { useWealth } from './wealthData'
import { alerts } from './insights'
import { iso } from './plan'
import { parseISO, subDays } from 'date-fns'
import { buildNotices, prefsOf } from './agenda'
import { monthOf } from './plan'

export function useNotices() {
  const { boot } = useApp(), t = boot.today, s = useRead<Schedule[]>('list_schedules'), l = useRead<Loan[]>('list_loans'), d = useRead<Debt[]>('list_debts'), i = useRead<Investment[]>('list_investments'), g = useRead<Goal[]>('list_goals'), b = useRead<BudgetData>('get_budgets', { p_month: monthOf(t) }), st = useRead<Record<string, string>>('list_notice_state'), w = useWealth(), x = useRead<{ rows: Txn[] }>('list_transactions', { f: { from: iso(subDays(parseISO(t), 30)), limit: 1000 } }), wd = w.data, prefs = useMemo(() => prefsOf(boot.profile.notify), [boot.profile.notify])
  const extra = useMemo(() => wd && x.data ? alerts({ today: t, first: wd.first, prefs, plan: w.plan.allocation, accounts: wd.accounts, assets: wd.assets, investments: wd.investments, flows: wd.flows, txns: x.data.rows, slices: wd.slices, holdings: wd.holdings }) : null, [wd, x.data, prefs, t, w.plan.allocation])
  const all = [s, l, d, i, g, b, st, x], bad = all.find(q => q.error)
  const list = useMemo(() => s.data && l.data && d.data && i.data && g.data && b.data && st.data && extra ? buildNotices({ today: t, prefs, extra, state: st.data, schedules: s.data, loans: l.data, debts: d.data, investments: i.data, goals: g.data, budgets: b.data }) : null, [t, prefs, extra, s.data, l.data, d.data, i.data, g.data, b.data, st.data])
  return { list, error: bad?.error ?? w.error, retry: () => { all.forEach(q => q.refetch()); w.retry() } }
}
/** Records automatic items that have come due. The database refuses a date it already has, so opening two tabs is safe. */
export function useAutoRecord() {
  const { boot, toast } = useApp(), act = useAct(), q = useRead<Schedule[]>('list_schedules'), tried = useRef(''), waiting = q.data?.filter(s => s.mode === 'auto' && !s.paused && !s.last_error && s.due.length).map(s => s.id + s.due.join()).join() ?? ''
  useEffect(() => {
    if (!waiting || tried.current === waiting) return
    tried.current = waiting
    act('schedule.run', {}).then(r => { if (r.recorded) toast(`${r.recorded} repeating item${r.recorded === 1 ? ' was' : 's were'} recorded for you`); if (r.failed) toast('A repeating item could not be recorded. See Notifications.', true) }, e => toast(e.message, true))
  }, [waiting, act, toast, boot.today])
}
const FLAG = 'pt-popups'
export const popups = { supported: 'Notification' in window, on: () => popups.supported && Notification.permission === 'granted' && localStorage.getItem(FLAG) === '1', set: async (on: boolean) => { if (on && (await Notification.requestPermission()) !== 'granted') return false; localStorage.setItem(FLAG, on ? '1' : '0'); return on } }
/** Shows new notices through the browser while a tab is open. They carry no amounts, because they can appear on a locked screen. */
export function usePopups(list: ReturnType<typeof useNotices>['list']) {
  const { backend } = useApp()
  useEffect(() => {
    if (!list || backend.mode === 'demo' || !popups.on()) return
    const seen: string[] = JSON.parse(localStorage.getItem('pt-popped') ?? '[]'), fresh = list.filter(n => !n.read && !seen.includes(n.key)); if (!fresh.length) return
    try { new Notification(fresh.length === 1 ? fresh[0].title : `${fresh.length} things need your attention`, { body: fresh.length === 1 ? 'Open PesaTrack for details' : fresh.slice(0, 3).map(n => n.title).join('\n'), icon: import.meta.env.BASE_URL + 'icon.svg', tag: 'pesatrack' }) } catch { return /* some phones only allow this through an installed app */ }
    localStorage.setItem('pt-popped', JSON.stringify([...seen, ...fresh.map(n => n.key)].slice(-300)))
  }, [list, backend.mode])
}
