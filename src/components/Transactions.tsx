import { useState } from 'react'
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight } from 'lucide-react'
import { useAct, useApp, useRead } from '../lib/app'
import type { Txn } from '../lib/types'
import { formFor, fromTxn } from '../lib/forms'
import { day, stamp, tone, txnTitle, typeLabel } from '../lib/labels'
import { D } from '../lib/money'
import { Button, Dialog, Empty, Failed, Loading, Money } from './ui'
import { useForms } from './FormHost'
import { Row } from './Layout'
import { Attachments } from './Documents'

export function TxnList({ filter, balances, empty, only }: { only?: number; filter: Record<string, unknown>; balances?: boolean; empty?: React.ReactNode }) {
  const [limit, setLimit] = useState(only ?? 30), [open, setOpen] = useState<string | null>(null), q = useRead<{ total: number; rows: Txn[] }>('list_transactions', { f: { ...filter, limit } })
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />; if (!q.data) return <Loading />
  if (!q.data.rows.length) return <>{empty ?? <Empty title="Nothing here yet">No transactions match.</Empty>}</>
  return <><ul className="divide-y divide-line">{q.data.rows.map(t => {
    const k = tone(t), Icon = k === 'in' ? ArrowDownLeft : k === 'out' ? ArrowUpRight : ArrowLeftRight, own = balances && t.delta !== null, v = own ? D(t.delta) : k === 'out' ? D(t.amount).abs().neg() : D(t.amount)
    return <li key={t.id}><Row onClick={() => setOpen(t.id)}><span className="flex min-w-0 items-center gap-3"><span className={`grid size-9 shrink-0 place-items-center rounded-full ${k === 'in' ? 'bg-brand-soft text-pos' : k === 'out' ? 'bg-neg-soft text-neg' : 'bg-sunk text-muted'}`}><Icon size={17} /></span><span className="min-w-0"><span className={`block truncate font-semibold ${t.status === 'void' ? 'line-through opacity-60' : ''}`}>{txnTitle(t)}</span><span className="block truncate text-sm text-muted">{day(t.date)}, {typeLabel[t.type]?.toLowerCase()}{t.reference ? `, ${t.reference}` : ''}</span></span></span>
      <span className="shrink-0 text-right"><span className="block font-semibold"><Money v={v} cur={t.currency} sign={own || k !== 'move'} tone={!own && k !== 'move'} /></span>{own && <span className="block text-sm text-muted"><Money v={t.balance} cur={t.currency} /></span>}</span></Row></li>
  })}</ul>{!only && q.data.total > q.data.rows.length && <Button className="mt-3" onClick={() => setLimit(l => l + 50)}>Show more ({q.data.total - q.data.rows.length} left)</Button>}
    {open && <TxnDialog id={open} close={() => setOpen(null)} />}</>
}
export function TxnDialog({ id, close }: { id: string; close(): void }) {
  const q = useRead<Txn>('get_transaction', { p_id: id }), form = useForms(), act = useAct(), { toast } = useApp(), [ask, setAsk] = useState(false), [note, setNote] = useState<string | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), t = q.data
  if (!t || t.id !== id) return <Dialog title="Transaction" onClose={close}><div className="p-5">{q.error ? <Failed error={q.error} /> : <Loading />}</div></Dialog>
  const key = formFor(t), live = t.status === 'posted'
  const run = async (f: () => Promise<unknown>, m: string) => { setBusy(true); setErr(''); try { await f(); toast(m); close() } catch (e) { setErr((e as Error).message) } setBusy(false) }
  const info: [string, React.ReactNode][] = [['Date', day(t.date)], ['Type', typeLabel[t.type]], ['From', t.from_name], ['To', t.to_name], ['Fee', D(t.fee).isZero() ? null : <Money v={t.fee} cur={t.currency} />], ['Reference', t.reference], ['Reason', t.payload.reason], ['Payment method', t.payload.payment_method], ['Recorded', stamp(t.created_at)]]
  return <Dialog title={txnTitle(t)} onClose={close}><div className="space-y-5 overflow-y-auto p-5">
    {!live && <p className="rounded-xl bg-sunk p-3"><b>{t.replaced_by ? 'Replaced by a later edit.' : 'Reversed.'}</b> It no longer counts towards any balance.{t.void_reason && ` Reason: ${t.void_reason}`}</p>}
    <p className="text-3xl font-extrabold"><Money v={t.amount} cur={t.currency} /></p>
    <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">{info.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right font-medium break-words">{v}</dd></div>)}</dl>
    {note === null ? t.notes && <p className="rounded-xl bg-sunk p-3 whitespace-pre-wrap">{t.notes}</p> : <div><label htmlFor="tn" className="mb-1 block font-semibold">Note</label><textarea id="tn" className="input" rows={3} value={note} onChange={e => setNote(e.target.value)} /><Button small className="mt-2" look="primary" disabled={busy} onClick={() => run(() => act('txn.note', { id, notes: note }), 'Note saved')}>Save note</Button></div>}
    <Attachments target={{ transaction_id: id }} plain />
    <details><summary className="min-h-10 py-2 font-semibold">How this was recorded</summary><p className="mb-2 text-sm text-muted">Every transaction adds up to zero, so nothing is counted twice.</p><ul className="text-sm">{t.entries?.map((e, i) => <li key={i} className="flex justify-between gap-3 py-1"><span>{e.account}</span><Money v={e.amount} cur={e.currency} sign /></li>)}{!t.entries?.length && <li>No balances changed.</li>}</ul></details>
    {!!t.earlier?.length && <div><h3 className="font-semibold">Earlier versions</h3><ul className="mt-1 divide-y divide-line text-sm">{t.earlier.map((e, i) => <li key={i} className="py-2"><Money v={e.amount} cur={t.currency} /> on {day(e.date)}<span className="block text-muted">Changed {stamp(e.replaced_at)}. {e.reason}</span></li>)}</ul></div>}
    {err && <p role="alert" className="rounded-xl bg-neg-soft p-3 font-medium text-neg">{err}</p>}
    {ask && <div className="rounded-xl border border-neg p-4"><p className="font-bold">Reverse this transaction?</p><p className="mb-3 text-sm text-muted">Every balance and past total returns to what it would have been without it. The record stays under Reversed.</p><div className="flex gap-2"><Button onClick={() => setAsk(false)}>Keep it</Button><Button look="danger" disabled={busy} onClick={() => run(() => act('txn.void', { id }), 'Transaction reversed')}>Reverse</Button></div></div>}
  </div>
    <div className="flex flex-wrap gap-2 border-t border-line p-4">{live && key && <Button look="primary" onClick={() => { close(); form(key, { ...fromTxn(t.type, t.payload), _edit: true }, { txn: t }) }}>Edit</Button>}{key && !['opening', 'inv_close', 'valuation', 'reconcile'].includes(t.type) && <Button onClick={() => { const { date: _d, reference: _r, ...p } = t.payload; const v = fromTxn(t.type, p); delete v._was; close(); form(key, v) }}>Duplicate</Button>}{live && note === null && <Button onClick={() => setNote(t.notes ?? '')}>{t.notes ? 'Edit note' : 'Add note'}</Button>}{live && !ask && <Button look="quiet" onClick={() => setAsk(true)}>Reverse</Button>}</div>
  </Dialog>
}
