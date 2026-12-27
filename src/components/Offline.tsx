import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { Link } from 'react-router'
import { CloudOff } from 'lucide-react'
import { useApp, useRead } from '../lib/app'
import type { Account, Investment, Json } from '../lib/types'
import { day, stamp } from '../lib/labels'
import { cleanAmount, group, money, tidyAmount } from '../lib/money'
import { vault, type Entry, type Snapshot } from '../lib/vault'
import { Button, Dialog, Empty, Loading, Money, PageHead, Panel } from './ui'

const FLAG = 'pt-offline', plural = (n: number) => `${n} entr${n === 1 ? 'y' : 'ies'}`
/** The account this device keeps offline entries for. An id only, never a name or an email. */
export const offlineUser = () => localStorage.getItem(FLAG)
export const useVault = () => useSyncExternalStore(vault.subscribe, vault.state)
const hear = (f: () => void) => { addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f) } }
export const useOnline = () => useSyncExternalStore(hear, () => navigator.onLine)

/** Sends waiting entries as soon as it can, and keeps the encrypted lists of accounts and categories up to date. */
export function useOfflineSync() {
  const { backend, toast, boot } = useApp(), on = backend.mode === 'cloud', v = useVault(), online = useOnline(), qc = useQueryClient(), ready = v.waiting.filter(w => w.entry && !w.stuck).length, a = useRead<Account[]>('list_accounts', undefined, on && v.on), i = useRead<Investment[]>('list_investments', undefined, on && v.on), saved = useRef('')
  useEffect(() => {
    if (!on || !online || !ready) return
    const go = () => vault.send((action, p) => backend.act(action, p)).then(async r => { if (r.sent) { await qc.invalidateQueries(); toast(`${plural(r.sent)} made offline ${r.sent === 1 ? 'is' : 'are'} now saved`) } if (r.refused) toast(`${plural(r.refused)} made offline could not be saved. See Waiting entries.`, true) })
    void go(); const t = setInterval(go, 30_000); return () => clearInterval(t)
  }, [on, online, ready, backend, qc, toast])
  useEffect(() => {
    if (!on || !v.on || !a.data || !i.data) return; const names = new Map(boot.categories.map(c => [c.id, c.name]))
    const s: Snapshot = { base: boot.profile.base_currency, accounts: a.data.filter(x => !x.archived).map(x => ({ id: x.id, name: x.name, currency: x.currency })), investments: i.data.filter(x => !x.archived && !x.closed_on).map(x => ({ id: x.id, name: x.name, currency: x.currency })), categories: boot.categories.filter(c => ['active', 'passive', 'spending'].includes(c.flow)).map(c => ({ id: c.id, name: c.name, class: c.class, group: c.parent_id ? names.get(c.parent_id) : undefined })) }
    const k = JSON.stringify(s); if (k !== saved.current) { saved.current = k; void vault.saveSnapshot(s) }
  }, [on, v.on, a.data, i.data, boot])
}
export function OfflineBar() {
  const v = useVault(), online = useOnline(), [pin, setPin] = useState(false), n = v.waiting.length, stuck = v.waiting.filter(w => w.stuck).length, locked = v.waiting.some(w => !w.entry); if (online && !n) return null
  return <div role="status" className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4 py-2 text-sm font-semibold print:hidden ${stuck && online ? 'bg-neg-soft text-neg' : 'bg-info-soft text-info'}`}>
    <span className="inline-flex items-center gap-2">{!online && <CloudOff size={16} aria-hidden />}{!online ? n ? `You are offline. ${plural(n)} waiting on this device.` : v.on ? 'You are offline. You can still add entries.' : 'You are offline. Nothing can be saved until you are back.' : v.sending ? 'Sending what you added offline…' : stuck ? `${plural(stuck)} made offline could not be saved.` : `${plural(n)} made offline ${n === 1 ? 'is' : 'are'} waiting.`}</span>
    {n > 0 && (online && locked ? <button type="button" className="min-h-9 rounded-lg border border-current px-3" onClick={() => setPin(true)}>Enter PIN to send</button> : <Link to="/waiting" className="grid min-h-9 items-center rounded-lg border border-current px-3">See {n === 1 ? 'it' : 'them'}</Link>)}
    {pin && <Dialog title="Enter your offline PIN" onClose={() => setPin(false)}><div className="p-5 text-ink"><PinForm done={() => setPin(false)} /></div></Dialog>}</div>
}
function PinForm({ done }: { done?(): void }) {
  const [pin, setPin] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => { e.preventDefault(); if (!pin) return; setBusy(true); setErr(''); try { await vault.unlock(pin); done?.() } catch (x) { setErr((x as Error).message); setPin('') } setBusy(false) }
  return <form noValidate onSubmit={submit} className="space-y-3"><label htmlFor="op" className="block font-semibold">Offline PIN</label><input id="op" type="password" autoComplete="off" autoFocus className="input" value={pin} onChange={e => setPin(e.target.value)} />{err && <p role="alert" className="font-semibold text-neg">{err}</p>}<Button type="submit" look="primary" className="w-full" disabled={busy}>{busy ? 'Opening…' : 'Open'}</Button></form>
}

const kinds = [['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer'], ['contribution', 'Add to investment']] as const
/** A short form that needs only what is kept on the device. The full rules are applied when it is sent. */
export function OfflineEntry({ close }: { close(): void }) {
  const v = useVault(); return <Dialog title="Add an entry offline" onClose={close}>{v.unlocked ? <EntryForm close={close} /> : <div className="p-5"><p className="mb-4 text-muted">Your PIN opens the list of your accounts and categories.</p><PinForm /></div>}</Dialog>
}
function EntryForm({ close }: { close(): void }) {
  const [s, setS] = useState<Snapshot | null | undefined>(undefined), today = format(new Date(), 'yyyy-MM-dd'), [k, setK] = useState<typeof kinds[number][0]>('expense'), [x, setX] = useState({ amount: '', from: '', to: '', cat: '', date: today, description: '', reference: '', fee: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), id = useRef(crypto.randomUUID())
  useEffect(() => { vault.snapshot().then(setS, () => setS(null)) }, []); if (s === undefined) return <div className="p-5"><Loading /></div>
  if (!s?.accounts.length) return <div className="p-5"><Empty title="Not ready yet">Open PesaTrack once while you are online, so it can keep the names of your accounts here.</Empty></div>
  const put = (y: Partial<typeof x>) => { setErr(''); setX(o => ({ ...o, ...y })) }, from = s.accounts.find(a => a.id === x.from), cur = from?.currency ?? s.base, list = (xs: { id: string; name: string; currency?: string; group?: string }[]) => <><option value="">Choose</option>{xs.map(o => <option key={o.id} value={o.id}>{o.group ? `${o.group}: ` : ''}{o.name}</option>)}</>
  const save = async (e: FormEvent) => { e.preventDefault(); const amount = tidyAmount(x.amount), need = !Number(amount) ? 'Enter the amount' : !x.from ? 'Choose the account' : (k === 'expense' || k === 'income') && !x.cat ? 'Choose a category' : (k === 'transfer' || k === 'contribution') && !x.to ? 'Choose where it went' : !x.date || x.date > today ? 'Enter a date that is not in the future' : ''; if (need) { setErr(need); return }
    const p: Json = { type: k, date: x.date, amount, fee: Number(x.fee) ? tidyAmount(x.fee) : undefined, description: x.description.trim() || undefined, reference: x.reference.trim() || undefined, ...(k === 'transfer' ? { from_id: x.from, to_id: x.to } : k === 'contribution' ? { account_id: x.from, investment_id: x.to } : { account_id: x.from, category_id: x.cat }) }
    const label = p.description ?? (k === 'transfer' ? `${from!.name} to ${s.accounts.find(a => a.id === x.to)!.name}` : k === 'contribution' ? `Added to ${s.investments.find(a => a.id === x.to)!.name}` : s.categories.find(c => c.id === x.cat)!.name)
    setBusy(true); try { await vault.add({ id: id.current, action: 'txn.post', p, label, amount, cur }); close() } catch (y) { setErr((y as Error).message); setBusy(false) } }
  const F = 'mb-1 block font-semibold'
  return <form noValidate onSubmit={save} className="flex min-h-0 flex-col"><div className="space-y-4 overflow-y-auto p-5"><div className="grid grid-cols-2 gap-2" role="group" aria-label="What happened">{kinds.map(([v, l]) => <Button key={v} aria-pressed={k === v} look={k === v ? 'primary' : 'plain'} onClick={() => { setK(v); put({ to: '', cat: '' }) }}>{l}</Button>)}</div>
    <div><label htmlFor="oa" className={F}>Amount ({cur})</label><input id="oa" inputMode="decimal" autoComplete="off" className="input font-semibold" placeholder="0.00" value={x.amount} onChange={e => put({ amount: cleanAmount(e.target.value) })} /></div>
    <div><label htmlFor="of" className={F}>{k === 'income' ? 'Into' : 'From'}</label><select id="of" className="input" value={x.from} onChange={e => put({ from: e.target.value, to: '' })}>{list(s.accounts)}</select></div>
    {k === 'expense' || k === 'income' ? <div><label htmlFor="oc" className={F}>Category</label><select id="oc" className="input" value={x.cat} onChange={e => put({ cat: e.target.value })}>{list(s.categories.filter(c => c.class === k))}</select></div> : <div><label htmlFor="ot" className={F}>To</label><select id="ot" className="input" value={x.to} onChange={e => put({ to: e.target.value })}>{list((k === 'transfer' ? s.accounts : s.investments).filter(a => a.id !== x.from && a.currency === cur))}</select></div>}
    <div className="grid grid-cols-2 gap-3"><div><label htmlFor="od" className={F}>Date</label><input id="od" type="date" max={today} className="input" value={x.date} onChange={e => put({ date: e.target.value })} /></div>{k !== 'income' && <div><label htmlFor="oe" className={F}>Fee</label><input id="oe" inputMode="decimal" className="input" placeholder="0.00" value={x.fee} onChange={e => put({ fee: cleanAmount(e.target.value) })} /></div>}</div>
    <div><label htmlFor="on" className={F}>Description</label><input id="on" className="input" maxLength={200} placeholder="Optional" value={x.description} onChange={e => put({ description: e.target.value })} /></div><div><label htmlFor="or" className={F}>Reference number</label><input id="or" className="input" maxLength={80} placeholder="e.g. M-Pesa code" value={x.reference} onChange={e => put({ reference: e.target.value })} /></div></div>
    <div className="space-y-3 border-t border-line p-4">{err && <p role="alert" className="text-sm font-semibold text-neg">{err}</p>}<div className="flex gap-2"><Button onClick={close}>Cancel</Button><Button type="submit" look="primary" className="flex-1" disabled={busy}>Keep on this device</Button></div></div></form>
}
function Waiting({ plain }: { plain?: boolean }) {
  const v = useVault(), [ask, setAsk] = useState(''), amount = (e: Entry) => e.amount && (plain ? <>{money(e.amount, e.cur)}</> : <Money v={e.amount} cur={e.cur} />)
  if (!v.waiting.length) return <p className="text-muted">Nothing is waiting.</p>
  return <ul className="divide-y divide-line">{v.waiting.map(w => <li key={w.id} className="py-3"><div className="flex justify-between gap-3"><span className="min-w-0"><b className="break-words">{w.entry?.label ?? 'Locked entry'}</b><span className="block text-sm text-muted">{w.entry?.p.date ? `${day(w.entry.p.date)}. ` : ''}Added {stamp(new Date(w.at).toISOString())}</span></span>{w.entry && <b className="shrink-0">{amount(w.entry)}</b>}</div>
    {w.entry?.error && <p className="mt-1 font-semibold text-neg">{w.entry.error}</p>}<div className="mt-2 flex flex-wrap gap-2">{w.stuck && w.entry && <Button small onClick={() => vault.retry(w.id)}>Try again</Button>}{ask === w.id ? <><Button small onClick={() => setAsk('')}>Keep it</Button><Button small look="danger" onClick={() => vault.remove(w.id)}>Delete it</Button></> : <Button small look="quiet" onClick={() => setAsk(w.id)}>Delete</Button>}</div></li>)}</ul>
}
export function WaitingPage() { const v = useVault(); return <><PageHead title="Waiting entries" note="Made without a connection and not saved to your records yet" /><Panel>{v.waiting.some(w => !w.entry) && <div className="mb-5 max-w-sm"><PinForm /></div>}<Waiting /></Panel></> }

/** All that opens without a connection: adding entries. Balances and past records are never kept on the device. */
export function OfflineScreen({ retry, signedOut }: { retry(): void; signedOut?: boolean }) {
  const v = useVault(), online = useOnline(), [add, setAdd] = useState(false); useEffect(() => { void vault.use(offlineUser()) }, [])
  useEffect(() => { let t = 0; const reset = () => { clearTimeout(t); t = window.setTimeout(() => vault.lock(), 5 * 60_000) }; reset(); addEventListener('pointerdown', reset); addEventListener('keydown', reset); return () => { clearTimeout(t); removeEventListener('pointerdown', reset); removeEventListener('keydown', reset) } }, [])
  return <main className="mx-auto max-w-lg px-5 py-8"><div className="mb-6 flex items-center gap-2.5 font-extrabold"><img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="size-9 rounded-lg" />PesaTrack</div><PageHead title={online && signedOut ? 'Offline entries' : 'No connection'} note="Add what happened now. It is saved to your records the next time you open PesaTrack with a connection." /><div className="space-y-5">
    {!v.on ? <Empty title="Offline entry is not turned on" action={<Button onClick={retry}>Try again</Button>}>Turn it on in Settings when you are next online.</Empty> : v.unlocked ? <><Button look="primary" className="w-full" onClick={() => setAdd(true)}>Add an entry</Button><Panel title={`Waiting to be sent (${v.waiting.length})`}><Waiting plain /></Panel><Button onClick={() => vault.lock()}>Lock</Button></> : <Panel>{v.waiting.length > 0 && <p className="mb-3 font-semibold">{plural(v.waiting.length)} waiting to be sent.</p>}<PinForm /></Panel>}
    <Button className="w-full" onClick={retry}>{online && signedOut ? 'Go to sign in' : 'Try to connect'}</Button><p className="text-sm text-muted">Your balances and past records are not kept on this device.</p></div>{add && <OfflineEntry close={() => setAdd(false)} />}</main>
}

export function OfflineSettings() {
  const v = useVault(), { toast } = useApp(), [mode, setMode] = useState<'' | 'on' | 'pin' | 'off'>(''), [old, setOld] = useState(''), [pin, setPin] = useState(''), [again, setAgain] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const back = useCallback(() => { setMode(''); setOld(''); setPin(''); setAgain(''); setErr('') }, []), run = async (f: () => Promise<void>, m: string) => { setBusy(true); setErr(''); try { await f(); toast(m); back() } catch (e) { setErr((e as Error).message) } setBusy(false) }
  const save = (e: FormEvent) => { e.preventDefault(); if (pin !== again) { setErr('The two PINs are different'); return } void run(async () => { if (mode === 'pin') await vault.changePin(old, pin); else { await vault.create(pin); localStorage.setItem(FLAG, vault.state().user!) } }, mode === 'pin' ? 'PIN changed' : 'Offline entry is on') }
  const box = (id: string, l: string, val: string, set: (v: string) => void, hint?: string) => <div><label htmlFor={id} className="mb-1 block font-semibold">{l}</label><input id={id} type="password" autoComplete="off" className="input" value={val} onChange={e => { setErr(''); set(e.target.value) }} />{hint && <p className="mt-1 text-sm text-muted">{hint}</p>}</div>
  return <Panel title="Offline entry on this device"><p className="mb-3 text-muted">{v.on ? 'You can add entries without a connection. They are locked with your PIN until they are sent.' : 'Add expenses, income and transfers when you have no connection. They wait on this device, encrypted, and are saved when you are back online.'}</p>
    {mode === 'on' || mode === 'pin' ? <form noValidate onSubmit={save} className="space-y-3">{mode === 'pin' && box('p0', 'Current PIN', old, setOld)}{box('p1', 'New PIN', pin, setPin, 'At least 6 characters. Letters make it much harder to guess. Never use your M-Pesa or bank PIN.')}{box('p2', 'Same PIN again', again, setAgain)}<p className="text-sm text-muted">If you forget it, anything still waiting on this device is lost. Your saved records are not affected.</p><div className="flex gap-2"><Button onClick={back}>Cancel</Button><Button type="submit" look="primary" disabled={busy}>{busy ? 'Saving…' : mode === 'pin' ? 'Change PIN' : 'Turn on'}</Button></div></form>
      : mode === 'off' ? <div className="rounded-xl border border-neg p-4"><p className="font-bold">Turn off offline entry?</p><p className="mb-3 text-sm text-muted">{v.waiting.length ? `${plural(v.waiting.length)} still waiting will be deleted without being saved.` : 'Nothing is waiting, so nothing is lost.'}</p><div className="flex gap-2"><Button onClick={back}>Keep it on</Button><Button look="danger" disabled={busy} onClick={() => run(async () => { await vault.clear(); localStorage.removeItem(FLAG) }, 'Offline entry is off')}>Turn off</Button></div></div>
      : <div className="flex flex-wrap gap-2">{v.on ? <><Button onClick={() => setMode('pin')}>Change PIN</Button><Button look="quiet" onClick={() => setMode('off')}>Turn off</Button></> : <Button onClick={() => setMode('on')}>Set a PIN</Button>}</div>}{err && <p role="alert" className="mt-3 font-semibold text-neg">{err}</p>}</Panel>
}

let asked: any = null; if (typeof window !== 'undefined') addEventListener('beforeinstallprompt', e => { e.preventDefault(); asked = e; dispatchEvent(new Event('pt-install')) })
export function InstallPanel() {
  const [ask, setAsk] = useState<any>(asked); useEffect(() => { const f = () => setAsk(asked); addEventListener('pt-install', f); return () => removeEventListener('pt-install', f) }, [])
  if (matchMedia('(display-mode: standalone)').matches || !import.meta.env.PROD) return null
  return <Panel title="Install PesaTrack"><p className="mb-3 text-muted">Keep it on your home screen and open it like any other app.</p>{ask ? <Button onClick={async () => { ask.prompt(); await ask.userChoice; asked = null; setAsk(null) }}>Install</Button> : <p>On iPhone or iPad, use Share, then Add to Home Screen. On Android or a computer, choose Install in the browser menu.</p>}</Panel>
}
