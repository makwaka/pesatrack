import { useState } from 'react'
import { useAct, useApp } from '../lib/app'
import type { Schedule } from '../lib/types'
import { freqText, type Ev } from '../lib/agenda'
import { fromSchedule } from '../lib/forms'
import { day } from '../lib/labels'
import { useDates } from '../pages/Calendar'
import { useForms } from './FormHost'
import { Button, Money } from './ui'

/** Common bills to start from: name and category. */
export const billIdeas: [string, string][] = [['Rent', 'expense.rent'], ['Electricity', 'expense.electricity'], ['Water', 'expense.water'], ['Internet', 'expense.internet'], ['Airtime and data', 'expense.airtime'], ['School fees', 'expense.education'], ['Insurance', 'expense.insurance'], ['Subscription', 'expense.subscriptions']]

export function BillIdeas() {
  const { boot } = useApp(), form = useForms()
  return <div className="flex flex-wrap gap-2">{billIdeas.map(([title, code]) => { const c = boot.categories.find(k => k.code === code); return c && <Button key={code} small onClick={() => form('spending', { status: 'due', repeat: 'month:1', description: title, category_id: c.id })}>{title}</Button> })}<Button small look="primary" onClick={() => form('spending', { status: 'due', repeat: 'month:1' })}>Something else</Button></div>
}

/** One bill. With `e` it is one date of it still to pay or skipped, without it the bill itself and when it comes next. */
export function BillRow({ s, e }: { s: Schedule; e?: Ev }) {
  const { boot, toast } = useApp(), act = useAct(), form = useForms(), dates = useDates(), [more, setMore] = useState(false), [ask, setAsk] = useState(false), skipped = e?.state === 'skipped', late = !!e && !e.state && e.date < boot.today
  const remove = async () => { try { await act('schedule.delete', { id: s.id }); toast('Bill removed') } catch (x) { toast((x as Error).message, true) } }
  const status = !e ? s.paused ? 'Paused' : s.next ? `Next due ${day(s.next)}` : 'Finished' : skipped ? `Skipped, was due ${day(e.date)}` : late ? `Overdue since ${day(e.date)}` : e.date === boot.today ? 'Due today' : `Due ${day(e.date)}`
  return <li className="py-3"><div className="flex justify-between gap-3"><div className="min-w-0"><b className={`block truncate ${skipped ? 'line-through opacity-60' : ''}`}>{s.title}</b><p className="text-sm text-muted"><span className={late ? 'font-semibold text-neg' : ''}>{status}</span>{s.unit !== 'once' && `, ${freqText(s).toLowerCase()}`}{s.mode === 'auto' && !e?.state && ', recorded for you'}</p></div><b className="shrink-0"><Money v={s.payload.amount} cur={s.currency} /></b></div>
    {ask ? <div className="mt-2 rounded-xl border border-neg p-3"><p className="mb-2 font-semibold">Remove this bill? Payments you already recorded stay.</p><div className="flex gap-2"><Button small onClick={() => setAsk(false)}>Keep it</Button><Button small look="danger" onClick={remove}>Remove</Button></div></div>
      : <div className="mt-1.5 flex flex-wrap gap-2">{e && !e.state && <Button small onClick={() => dates.record(s, e.date)}>Mark as paid</Button>}{skipped && <Button small onClick={() => dates.undo(s, e!.date)}>Undo skip</Button>}
        {more ? <>{e && !e.state && <Button small look="quiet" onClick={() => dates.skip(s, e.date)}>Skip this one</Button>}<Button small look="quiet" aria-label={`Edit ${s.title}`} onClick={() => form('editBill', fromSchedule(s))}>Edit</Button><Button small look="quiet" aria-label={`Remove ${s.title}`} onClick={() => setAsk(true)}>Remove</Button></> : <Button small look="quiet" aria-label={`Change ${s.title}`} aria-expanded={false} onClick={() => setMore(true)}>Change</Button>}</div>}</li>
}
