import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, ChevronDown, TriangleAlert } from 'lucide-react'
import { useApp, useAct, useRead } from '../lib/app'
import { forms, payloadOf, type Field, type FormCtx, type V } from '../lib/forms'
import type { Account, Asset, Debt, Investment, Json, Loan, Person, Txn } from '../lib/types'
import { cleanAmount, D, group } from '../lib/money'
import { typeLabel } from '../lib/labels'
import { Button, Combo, Dialog, Loading, Money } from './ui'
import { offlineError } from '../lib/backend'
import { vault } from '../lib/vault'

interface Open { key: string; args: V; txn?: Txn; onDone?: (r: Json) => void; n: number }
type Opener = (key: string, args?: V, o?: { txn?: Txn; onDone?: (r: Json) => void }) => void
const Ctx = createContext<Opener>(() => {})
/** openForm('addMoney', { investment_id }) from anywhere. */
export const useForms = () => useContext(Ctx)
export function FormHost({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null)
  const opener = useCallback<Opener>((key, args = {}, o = {}) => setOpen(p => ({ key, args, ...o, n: (p?.n ?? 0) + 1 })), [])
  return <Ctx.Provider value={opener}>{children}{open && <FormLoader key={open.n} open={open} close={() => setOpen(null)} />}</Ctx.Provider>
}
function FormLoader({ open, close }: { open: Open; close(): void }) {
  const { boot } = useApp()
  const a = useRead<Account[]>('list_accounts'), i = useRead<Investment[]>('list_investments'), l = useRead<Loan[]>('list_loans'), p = useRead<Person[]>('list_people'), d = useRead<Debt[]>('list_debts'), s = useRead<Asset[]>('list_assets')
  if (!a.data || !i.data || !l.data || !p.data || !d.data || !s.data) return <Dialog title={forms[open.key].title} onClose={close}><div className="p-5">{a.error ? <p role="alert">{a.error.message}</p> : <Loading />}</div></Dialog>
  return <TheForm open={open} close={close} c={{ boot, accounts: a.data, investments: i.data, loans: l.data, people: p.data, debts: d.data, assets: s.data }} />
}
interface Preview { net_before: string; net_after: string; changes: { id: string; name: string; kind: string; currency: string; before: string; after: string }[] }

function TheForm({ open, close, c }: { open: Open; close(): void; c: FormCtx }) {
  const def = forms[open.key], { toast, backend, hidden } = useApp(), act = useAct(), uid = useId()
  const [v, setV] = useState<V>(() => { const start: V = { date: c.boot.today, ...def.init?.(c, open.args), ...open.args }; const k = Object.keys(open.args)[0]; return def.derive ? def.derive(start, open.args.amount !== undefined && !open.txn && !open.args._was ? 'amount' : k ?? '', c) : start })
  const [more, setMore] = useState(!!open.txn), [tried, setTried] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [reason, setReason] = useState('')
  const [pv, setPv] = useState<{ data?: Preview; error?: string }>({}), client = useRef(crypto.randomUUID()), form = useRef<HTMLFormElement>(null)
  const set = (k: string, x: any) => { client.current = crypto.randomUUID(); setError(''); setV(o => { const n = { ...o, [k]: x }; return def.derive ? def.derive(n, k, c) : n }) }
  const visible = def.fields.filter(f => !f.when || f.when(v, c)), missing = visible.filter(f => f.required && f.kind !== 'multi' && (v[f.name] === undefined || v[f.name] === null || String(v[f.name]).trim() === ''))
  const problem = def.check?.(v, c)
  const request = useMemo(() => {
    const p = payloadOf(def, v, c)
    return open.txn ? { action: 'txn.edit', p: { id: open.txn.id, txn: p, reason: reason || undefined } } : { action: typeof def.action === 'string' ? def.action : def.action(v), p }
  }, [v, reason])
  const ready = !missing.length && !problem, sig = JSON.stringify(request)
  useEffect(() => {
    if (!def.preview || !ready) { setPv({}); return }
    let live = true
    const t = setTimeout(() => backend.act(request.action, request.p, true).then(d => live && setPv({ data: d as Preview }), e => live && setPv({ error: e.message })), 300)
    return () => { live = false; clearTimeout(t) }
  }, [sig, ready])
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setTried(true)
    if (missing.length || problem) { if (missing.some(f => f.more)) setMore(true); setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()); return }
    setBusy(true); setError('')
    try { const r = await act(request.action, { ...request.p, client_id: client.current }); toast(open.txn ? 'Changes saved' : def.done); close(); open.onDone?.(r) } catch (x) {
      // The same id goes with it, so if the first try did reach the database it is not saved twice.
      if (backend.mode === 'cloud' && request.action === 'txn.post' && vault.state().on && offlineError((x as Error).message)) {
        try { const p = request.p as Json; await vault.add({ id: client.current, action: 'txn.post', p, label: p.description || typeLabel[p.type] || 'Entry', amount: p.amount ?? p.principal, cur: c.accounts.find(a => a.id === (p.account_id ?? p.from_id ?? p.subject_id))?.currency }); toast('Saved on this device. It will be sent when you are back online.'); close(); return } catch (y) { setError((y as Error).message); setBusy(false); return }
      }
      setError((x as Error).message); setBusy(false) }
  }
  const row = (f: Field) => <Control key={f.name + f.label} f={f} v={v} c={c} set={x => set(f.name, x)} id={`${uid}-${f.name}`} invalid={tried && missing.includes(f)} />
  const main = visible.filter(f => !f.more), extra = visible.filter(f => f.more), note = typeof def.note === 'function' ? def.note(c, v) : def.note
  return <Dialog title={open.txn ? `Edit: ${typeLabel[open.txn.type] ?? 'transaction'}` : def.title} onClose={close}>
    <form ref={form} noValidate onSubmit={submit} className="flex min-h-0 flex-col">
      <div className="space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
        {note && <p className="text-sm text-muted">{note}</p>}
        {main.map(row)}
        {extra.length > 0 && <div><button type="button" aria-expanded={more} onClick={() => setMore(m => !m)} className="flex min-h-10 items-center gap-1.5 font-semibold text-brand"><ChevronDown size={17} className={more ? 'rotate-180' : ''} />{more ? 'Fewer details' : 'More details'}</button>{more && <div className="mt-3 space-y-4">{extra.map(row)}</div>}</div>}
        {open.txn && <div><label className="mb-1 block font-semibold" htmlFor={uid + 'r'}>Reason for the change</label><input id={uid + 'r'} className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="Optional. Kept in the history" /></div>}
      </div>
      <div className="space-y-3 border-t border-line px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {pv.data && <PreviewBox d={pv.data} hidden={hidden} />}
        {(error || pv.error || (tried && (problem || missing.length > 0))) && <p role="alert" className="text-sm font-semibold text-neg">{error || (tried && missing.length ? `Fill in: ${missing.map(f => f.label.toLowerCase()).join(', ')}` : problem) || pv.error}</p>}
        <div className="flex gap-2"><Button onClick={close}>Cancel</Button><Button type="submit" look={def.danger ? 'danger' : 'primary'} className="flex-1" disabled={busy}>{busy ? 'Saving…' : open.txn ? 'Save changes' : def.save}</Button></div>
      </div>
    </form>
  </Dialog>
}
function PreviewBox({ d }: { d: Preview; hidden: boolean }) {
  const diff = D(d.net_after).minus(d.net_before), low = d.changes.find(x => x.kind === 'cash' && D(x.after).isNegative())
  return <div className="max-h-44 overflow-auto rounded-xl bg-sunk px-3.5 py-3 text-sm" aria-live="polite">
    <p className="mb-1 font-bold">After saving</p>
    {d.changes.map(x => <div key={x.id} className="flex flex-wrap justify-between gap-x-3"><span className="truncate">{x.name}</span><span className="flex items-center gap-1.5"><span className="text-muted max-sm:hidden"><Money v={x.before} cur={x.currency} /></span><ArrowRight size={13} className="text-muted max-sm:hidden" /><b><Money v={x.after} cur={x.currency} /></b></span></div>)}
    <div className="mt-1 flex justify-between gap-3 border-t border-line pt-1.5"><span>Net worth</span><b>{diff.isZero() ? 'No change' : <Money v={diff} sign tone />}</b></div>
    {low && <p className="mt-1.5 flex items-center gap-1.5 font-semibold text-warn"><TriangleAlert size={15} />{low.name} would go below zero</p>}
  </div>
}
function Control({ f, v, c, set, id, invalid }: { f: Field; v: V; c: FormCtx; set(x: any): void; id: string; invalid: boolean }) {
  const [focus, setFocus] = useState(false), x = v[f.name], hint = typeof f.hint === 'function' ? f.hint(v, c) : f.hint, cur = f.cur?.(v, c), common = { id, 'aria-invalid': invalid || undefined, 'aria-describedby': hint ? id + 'h' : undefined }
  const text = x === null || x === undefined ? '' : String(x)
  if (f.kind === 'check') return <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-(--brand)" checked={!!x} onChange={e => set(e.target.checked)} /><span><span className="font-semibold">{f.label}</span>{hint && <span className="block text-sm text-muted">{hint}</span>}</span></label>
  return <div><label htmlFor={id} className="mb-1 block font-semibold">{f.label}{!f.required && !f.more && f.kind !== 'color' && <span className="font-normal text-muted"> (optional)</span>}</label>
    {f.kind === 'money' ? <div className="relative"><span className="pointer-events-none absolute top-[11px] left-3 text-muted">{cur}</span><input {...common} inputMode="decimal" autoComplete="off" className="input pl-14 font-semibold" value={focus ? text : text && group(text)} placeholder="0.00" onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} onChange={e => set(cleanAmount(e.target.value))} /></div>
      : f.kind === 'number' ? <input {...common} inputMode={f.signed ? 'text' : 'decimal'} autoComplete="off" className="input" placeholder={f.placeholder} value={text} onChange={e => set((f.signed && /^\s*[-−]/.test(e.target.value) ? '-' : '') + cleanAmount(e.target.value))} />
      : f.kind === 'date' ? <input {...common} type="date" className="input" value={text} max={f.future ? undefined : c.boot.today} onChange={e => set(e.target.value)} />
      : f.kind === 'area' ? <textarea {...common} rows={3} className="input" value={text} onChange={e => set(e.target.value)} />
      : f.kind === 'color' ? <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={f.label}>{['#047857', '#2563EB', '#7C3AED', '#BE185D', '#C2410C', '#A16207', '#0E7490', '#475569'].map((k, i) => <button key={k} type="button" role="radio" aria-checked={x === k} aria-label={['Emerald', 'Blue', 'Violet', 'Pink', 'Orange', 'Gold', 'Teal', 'Slate'][i]} onClick={() => set(k)} className={`size-10 rounded-full border-4 ${x === k ? 'border-ink' : 'border-panel'}`} style={{ background: k }} />)}</div>
      : f.kind === 'select' ? <select {...common} className="input" value={text} onChange={e => set(e.target.value)}>{!(f.required && text) && !f.options!(c, v).some(o => o.value === text) && <option value="">Choose</option>}{f.options!(c, v).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      : f.kind === 'multi' ? <fieldset id={id} aria-label={f.label} className="max-h-56 divide-y divide-line overflow-auto rounded-[10px] border border-line px-3">{f.options!(c, v).map(o => { const on = (x ?? []).includes(o.value); return <label key={o.value} className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5"><input type="checkbox" className="size-5 shrink-0 accent-(--brand)" checked={on} onChange={() => set(on ? x.filter((y: string) => y !== o.value) : [...(x ?? []), o.value])} /><span className="min-w-0 flex-1 truncate">{o.label}</span><span className="shrink-0 text-sm text-muted">{o.note}</span></label> })}{!f.options!(c, v).length && <p className="py-2 text-muted">Nothing to choose yet</p>}</fieldset>
      : f.kind === 'combo' ? <Combo id={id} value={text} options={f.options!(c, v)} create={f.create} placeholder={f.placeholder} onChange={set} invalid={invalid} />
      : <input {...common} className="input" autoComplete="off" value={text} placeholder={f.placeholder} onChange={e => set(e.target.value)} />}
    {hint && <p id={id + 'h'} className="mt-1 text-sm text-muted">{hint}</p>}</div>
}
