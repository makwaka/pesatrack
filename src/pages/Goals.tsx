import { useState } from 'react'
import { BriefcaseBusiness, Car, Flag, GraduationCap, House, Map, Plane, ShieldCheck, Sprout, Target, TrendingUp, PartyPopper } from 'lucide-react'
import { useAct, useApp, useRead } from '../lib/app'
import type { Goal } from '../lib/types'
import { goalPlan } from '../lib/plan'
import { fromGoal } from '../lib/forms'
import { D, pctText } from '../lib/money'
import { day } from '../lib/labels'
import { Badge, Button, Empty, Failed, Loading, Money, PageHead, Progress } from '../components/ui'
import { useForms } from '../components/FormHost'

const icons: Record<string, typeof Target> = { target: Target, growth: TrendingUp, shield: ShieldCheck, home: House, land: Map, car: Car, work: BriefcaseBusiness, school: GraduationCap, plane: Plane, plant: Sprout, flag: Flag }
const pace = { ahead: ['Ahead', 'bg-brand-soft text-pos'], on: ['On track', 'bg-info-soft text-info'], behind: ['Behind', 'bg-warn-soft text-warn'] } as const
export function GoalLine({ g }: { g: Goal }) {
  const { boot } = useApp(), p = goalPlan(g, boot.today), Icon = icons[g.icon] ?? Target
  return <div><div className="mb-2 flex items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><Icon size={20} /></span><div className="min-w-0 flex-1"><b className="block leading-snug">{g.name}</b><span className="text-sm text-muted">{g.kind === 'debt_free' ? <><Money v={p.left} compact /> still owed of <Money v={p.total} compact /></> : <><Money v={g.current} compact /> of <Money v={p.total} compact />{g.kind === 'passive' && ' a month'}</>}</span></div>{p.reached ? <Badge k="Reached" /> : p.pace && g.status === 'active' ? <span className={`rounded-md px-2 py-0.5 text-xs font-bold whitespace-nowrap ${pace[p.pace][1]}`}>{pace[p.pace][0]}</span> : null}</div><Progress value={p.pct.toNumber()} label={`${g.name}: progress`} /></div>
}
function Card({ g }: { g: Goal }) {
  const { boot, toast } = useApp(), act = useAct(), form = useForms(), p = goalPlan(g, boot.today), [ask, setAsk] = useState(false), live = g.status === 'active'
  const run = async (a: string, x: object, m: string) => { try { await act(a, { id: g.id, ...x }); toast(m) } catch (e) { toast((e as Error).message, true) } }, to = (status: string, m: string) => () => run('goal.status', { status }, m)
  const facts: [string, React.ReactNode][] = [['Done', p.pct.isZero() ? '0%' : pctText(p.pct)], [g.kind === 'debt_free' ? 'Left to pay' : 'To go', p.reached ? null : <Money v={p.left} />], ['Target date', g.target_date && `${day(g.target_date)}${p.daysLeft! >= 0 ? `, ${p.daysLeft} days left` : ', passed'}`], [g.kind === 'passive' ? 'Growth needed each month' : g.kind === 'debt_free' ? 'To pay each month' : 'Needed each month', p.monthly && <><Money v={p.monthly} />{g.kind !== 'passive' && <span className="block text-sm font-normal text-muted"><Money v={p.weekly} /> a week</span>}</>],
    ['Likely to finish', p.reached ? null : p.eta ? <>{day(p.eta)}<span className="block text-sm font-normal text-muted">{p.basis === 'plan' ? <>If you add <Money v={g.monthly_target} compact /> a month{g.expected_return ? ` and it grows ${D(g.expected_return)}% a year` : ''}</> : `At your pace since ${day(g.start_date)}`}</span></> : 'Insufficient data'], ['Counts', g.links.length ? g.links.map(l => l.name).join(', ') : null]]
  return <li className="panel p-4 sm:p-5"><GoalLine g={g} />{g.description && <p className="mt-3 text-muted">{g.description}</p>}
    {p.reached && live && <p className="mt-3 flex items-center gap-2 rounded-xl bg-brand-soft p-3 font-semibold text-pos"><PartyPopper size={19} />You reached this goal. Well done.</p>}
    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">{facts.filter(f => f[1]).map(([l, v]) => <div key={l} className={l === 'Counts' || l === 'Likely to finish' ? 'col-span-2' : ''}><dt className="text-sm text-muted">{l}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
    {ask ? <div className="mt-4 rounded-xl border border-neg p-4"><p className="mb-3 font-semibold">Delete this goal? Your accounts and investments are not affected.</p><div className="flex gap-2"><Button small onClick={() => setAsk(false)}>Keep it</Button><Button small look="danger" onClick={() => run('goal.delete', {}, 'Goal deleted')}>Delete</Button></div></div>
      : <div className="mt-4 flex flex-wrap gap-2">{live && p.reached && <Button small look="primary" onClick={to('completed', 'Goal completed')}>Mark as completed</Button>}{live && g.kind === 'manual' && !p.reached && <Button small look="primary" onClick={() => form('goalProgress', { id: g.id, manual_amount: D(g.manual_amount).toFixed() })}>Update progress</Button>}{g.status !== 'completed' && <Button small onClick={() => form('editGoal', fromGoal(g))}>Edit</Button>}{live ? <Button small look="quiet" onClick={to('paused', 'Goal paused')}>Pause</Button> : <Button small onClick={to('active', 'Goal active again')}>{g.status === 'paused' ? 'Resume' : 'Reopen'}</Button>}{g.status !== 'archived' && <Button small look="quiet" onClick={to('archived', 'Goal archived')}>Archive</Button>}<Button small look="quiet" onClick={() => setAsk(true)}>Delete</Button></div>}</li>
}
export function GoalsPage() {
  const q = useRead<Goal[]>('list_goals'), form = useForms(), [old, setOld] = useState(false)
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />; if (!q.data) return <Loading />
  const of = (s: string) => q.data!.filter(g => g.status === s), live = of('active'), rest = [['Paused', of('paused')], ['Completed', of('completed')], ['Archived', of('archived')]] as const, n = q.data.length - live.length, twice = live.flatMap(g => g.links.map(l => l.id)).some((id, i, a) => a.indexOf(id) !== i), grid = (gs: Goal[]) => <ul className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">{gs.map(g => <Card key={g.id} g={g} />)}</ul>
  return <><PageHead title="Goals" note="What you are working towards"><Button look="primary" onClick={() => form('goal')}>Add a goal</Button></PageHead>
    {!live.length ? <Empty title="No goals yet" action={<Button look="primary" onClick={() => form('goal')}>Add a goal</Button>}>Aim for a net worth, an emergency fund, a plot of land or being free of debt. Progress follows your records by itself.</Empty> : <>{twice && <p className="mb-4 rounded-xl bg-sunk p-3 text-sm">Some goals count the same account or investment, so the same money shows as progress in each of them.</p>}{grid(live)}</>}
    {n > 0 && <div className="mt-6"><Button aria-expanded={old} onClick={() => setOld(o => !o)}>{old ? 'Hide' : 'Show'} {n} paused, completed or archived</Button>{old && rest.map(([l, gs]) => gs.length > 0 && <section key={l} className="mt-5"><h2 className="mb-3 text-lg font-bold">{l}</h2>{grid(gs)}</section>)}</div>}</>
}
export const GoalsPanel = ({ goals }: { goals: Goal[] }) => { const live = goals.filter(g => g.status === 'active').slice(0, 4), form = useForms(); return live.length ? <ul className="space-y-5">{live.map(g => <li key={g.id}><GoalLine g={g} /></li>)}</ul> : <><p className="mb-3 text-muted">Pick something to work towards and follow your progress here.</p><Button onClick={() => form('goal')}>Add a goal</Button></> }
