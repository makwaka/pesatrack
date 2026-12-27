import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useApp, useRead } from '../lib/app'
import type { CashFlow, Dash, Debt, Loan, Overview } from '../lib/types'
import { usePlanning, useWealth } from '../lib/wealthData'
import { insights, ratios, ratioText, type Ratio } from '../lib/insights'
import { fullMonths, monthEnd } from '../lib/plan'
import { useNotices } from '../lib/notify'
import { format, parseISO } from 'date-fns'
import { Button, Empty, Failed, Loading, Money, PageHead, Panel, Tabs } from '../components/ui'
import { Entry, Lines, Seg } from '../components/Plan'

const tabs: [string, string][] = [['/insights', 'Insights'], ['/insights/ratios', 'Ratios']], fresh = ['cash', 'spread', 'unusual', 'missed', 'values']
export function InsightsPage() {
  const w = useWealth(), l = useRead<Loan[]>('list_loans'), n = useNotices(), { boot } = useApp()
  if (w.error || l.error) return <Failed error={(w.error ?? l.error)!} retry={() => { w.retry(); l.refetch() }} />; if (!w.data || !l.data) return <Loading />
  const rows = insights({ today: boot.today, first: w.data.first, dash: w.data.dash, added: w.data.added, flows: w.data.flows, loans: l.data, investments: w.data.investments, safety: w.data.safety, freedom: w.data.freedom, slices: w.data.slices }), look = n.list?.filter(x => fresh.includes(x.kind)) ?? []
  return <><PageHead title="Insights" note="What your own records show" /><Tabs items={tabs} />{!boot.has_transactions ? <Empty title="Nothing to say yet">Record your balances and a few weeks of money in and out. Observations appear here by themselves.</Empty> : <div className="grid items-start gap-5 lg:grid-cols-2">
    <Panel title="What stands out"><Lines rows={rows} none="Nothing stands out yet. Come back after a full month of records." /></Panel>
    <Panel title="Worth checking" action={<Link to="/notifications" className="font-semibold text-brand">Choose alerts</Link>}>{look.length ? <ul className="divide-y divide-line">{look.slice(0, 12).map(x => <li key={x.key}><Link to={x.to} className="-mx-2 block rounded-lg px-2 py-2.5 hover:bg-sunk"><span className="font-semibold">{x.title}</span>{(x.amount || x.detail) && <span className="block text-sm text-muted">{x.amount && <Money v={x.amount} cur={x.cur} />}{x.amount && x.detail && '. '}{x.detail}</span>}</Link></li>)}</ul> : <p className="text-muted">Nothing unusual, repeated or out of date.</p>}</Panel></div>}</>
}
export function RatiosPage() {
  const { boot } = useApp(), t = boot.today, w = useWealth(), { plan, save } = usePlanning(), [span, setSpan] = useState<3 | 12>(3), months = useMemo(() => w.data ? fullMonths(t, w.data.first, span) : [], [w.data, t, span]), from = months.at(-1) ?? t, to = months[0] ? monthEnd(months[0]) : t, on = !!w.data
  const d = useRead<Dash>('get_dashboard', { p_from: from, p_to: to }, on), c = useRead<CashFlow>('get_cash_flow', { p_from: from, p_to: to }, on), o = useRead<Overview>('get_overview'), b = useRead<Debt[]>('list_debts'), l = useRead<Loan[]>('list_loans'), all = [d, c, o, b, l], bad = all.find(q => q.error)
  if (w.error || bad) return <Failed error={(w.error ?? bad!.error)!} retry={() => { w.retry(); all.forEach(q => q.refetch()) }} />; if (!w.data || !d.data || !c.data || !o.data || !b.data || !l.data) return <Loading />
  const rows = ratios({ today: t, months, period: d.data, cash: c.data, overview: o.data, flows: w.data.flows, debts: b.data, loans: l.data, investments: w.data.investments, safety: w.data.safety, freedom: w.data.freedom, mwr: w.data.portfolio.mwr }), name = (m: string) => format(parseISO(m), 'MMMM yyyy')
  return <><PageHead title="Insights" note="What your own records show" /><Tabs items={tabs} /><div className="mb-5 flex flex-wrap items-center gap-3"><Seg label="Months" items={[[3, 'Last 3 full months'], [12, 'Last 12 full months']] as const} value={span} set={setSpan} /><p className="text-sm text-muted">{months.length ? months.length === 1 ? name(months[0]) : `${name(months.at(-1)!)} to ${name(months[0])}` : 'No full month recorded yet'}</p></div>
    <p className="mb-5 max-w-prose text-muted">These describe your records. There is no single right number, so set your own target where you want one.</p>
    <ul className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">{rows.map(r => <Card key={r.key} r={r} target={plan.ratios[r.key] ?? null} save={v => { const next = { ...plan.ratios }; if (v === null) delete next[r.key]; else next[r.key] = v; return save('ratios', next, v === null ? 'Target removed' : 'Target saved') }} />)}</ul></>
}
function Card({ r, target, save }: { r: Ratio; target: number | null; save(v: number | null): Promise<boolean> }) {
  const [edit, setEdit] = useState(false), [v, setV] = useState(target), met = r.value !== null && target !== null ? r.good === 'up' ? r.value >= target : r.value <= target : null, show = (x: number) => r.unit === 'money' ? <Money v={Math.round(x)} /> : ratioText(r, x)
  return <li className="panel p-4 sm:p-5"><h2 className="text-sm font-semibold text-muted">{r.label}</h2><p className="text-2xl font-extrabold">{r.value === null ? <span className="text-lg">Insufficient data</span> : show(r.value)}</p><p className="mt-1 text-sm">{r.value === null ? r.why : r.about}</p>
    {target !== null && !edit && <p className={`mt-2 text-sm font-semibold ${met ? 'text-pos' : met === false ? 'text-warn' : 'text-muted'}`}>{met === null ? '' : met ? 'Meets your target of ' : 'Short of your target of '}{met === null && 'Your target is '}{r.good === 'up' ? 'at least ' : 'at most '}{show(target)}</p>}
    <details className="mt-3 border-t border-line pt-2"><summary className="min-h-9 py-1 text-sm font-semibold text-brand">How it is worked out</summary><p className="mt-1 text-sm">{r.formula}</p><dl className="mt-2 space-y-1 text-sm">{r.parts.map(([l, x]) => <div key={l} className="flex justify-between gap-3"><dt className="text-muted">{l}</dt><dd className="font-semibold">{x === null ? 'Insufficient data' : <Money v={x} />}</dd></div>)}</dl></details>
    {edit ? <div className="mt-3 space-y-2"><Entry label={`Your target (${r.good === 'up' ? 'at least' : 'at most'})`} money={r.unit === 'money'} suffix={r.unit === '%' ? '%' : r.unit === 'money' ? undefined : r.unit} value={v} set={setV} /><div className="flex gap-2"><Button small look="primary" onClick={async () => { if (await save(v)) setEdit(false) }}>Save</Button><Button small onClick={() => { setV(target); setEdit(false) }}>Cancel</Button></div></div> : <Button small look="quiet" className="mt-2 -ml-3" onClick={() => setEdit(true)}>{target === null ? 'Set my target' : 'Change target'}</Button>}</li>
}
