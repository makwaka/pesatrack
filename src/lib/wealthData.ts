import { useCallback, useMemo } from 'react'
import { useAct, useApp, useRead } from './app'
import type { Account, Added, Asset, Dash, Investment } from './types'
import { useFlows } from '../pages/Income'
import { fullMonths, shiftMonth } from './plan'
import { allocate, averageOf, freedom, holdings, planning, portfolio, safety } from './wealth'

/** Saved planning choices, and a way to change one section of them. */
export function usePlanning() {
  const { boot, toast } = useApp(), act = useAct(), plan = useMemo(() => planning(boot.profile.planning), [boot.profile.planning])
  const save = useCallback(async (section: string, value: unknown, done = 'Saved') => { try { await act('plan.save', { section, value }); toast(done); return true } catch (e) { toast((e as Error).message, true); return false } }, [act, toast])
  return { plan, save }
}
/** Everything the planning pages share, so every page shows the same number for the same thing. */
export function useWealth(on = true) {
  const { boot } = useApp(), t = boot.today, { plan } = usePlanning(), i = useRead<Investment[]>('list_investments', undefined, on), a = useRead<Account[]>('list_accounts', undefined, on), s = useRead<Asset[]>('list_assets', undefined, on), d = useRead<Dash>('get_dashboard', { p_from: shiftMonth(t, -12), p_to: t }, on), n = useRead<Added[]>('get_added', undefined, on), f = useFlows()
  const data = useMemo(() => {
    if (!i.data || !a.data || !s.data || !d.data || !n.data || !f.data) return null
    const three = fullMonths(t, f.first, 3), avg = (k: 'expenses' | 'contributed' | 'passive') => averageOf(d.data!.months, three, k), invested = i.data.reduce((x, v) => x + Number(v.base_value), 0), hs = holdings(plan.allocation, { investments: i.data, accounts: a.data, assets: s.data }), adding = Math.round(avg('contributed') ?? 0)
    return { first: f.first, investments: i.data, accounts: a.data, assets: s.data, dash: d.data, added: n.data, flows: f.data, months: three, expenses: avg('expenses'), passive: avg('passive'), adding, invested, holdings: hs, slices: allocate(hs, plan.allocation.targets),
      safety: safety(plan.emergency, { accounts: a.data, investments: i.data, flows: f.data, categories: boot.categories, today: t, first: f.first }), freedom: freedom(plan.independence, { today: t, expenses: avg('expenses'), invested, adding, passive: avg('passive') }), portfolio: portfolio(i.data, boot) }
  }, [i.data, a.data, s.data, d.data, n.data, f.data, f.first, plan, boot, t])
  const all = [i, a, s, d, n], bad = all.find(q => q.error)
  return { data, plan, error: (bad?.error ?? f.error) as Error | null, retry: () => { all.forEach(q => q.refetch()); f.retry() } }
}
export type Wealth = NonNullable<ReturnType<typeof useWealth>['data']>
