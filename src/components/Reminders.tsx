import { useCallback, useEffect, useState } from 'react'
import { useAct, useApp, useRead } from '../lib/app'
import type { Json } from '../lib/types'
import { day, stamp } from '../lib/labels'
import { Button, Failed, Loading, Panel } from './ui'

interface Reminders { email: boolean; hour: number; testing: boolean; last_ok: string | null; last_error: string | null; devices: { id: string; label: string; endpoint: string; created_at: string }[]; sender: { running: boolean; at: string; email: boolean; push_key: string | null } | null }
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const iPhone = () => /iPhone|iPad/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
const hourName = (h: number) => `${h % 12 || 12}:00 ${h < 12 ? 'am' : 'pm'}`
function deviceName() { const u = navigator.userAgent, b = /Edg/.test(u) ? 'Edge' : /OPR/.test(u) ? 'Opera' : /Firefox/.test(u) ? 'Firefox' : /Chrome/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'Browser'; return `${b} on ${/Android/.test(u) ? 'Android' : iPhone() ? 'iPhone or iPad' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : 'this device'}` }

/** Email and push reminders that arrive while the app is closed. It says plainly when nothing is there to send them. */
export function RemindersPanel() {
  const { backend, email, toast } = useApp(), act = useAct(), q = useRead<Reminders>('get_reminders'), [here, setHere] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const look = useCallback(async () => { if (!canPush()) return; const r = await navigator.serviceWorker.getRegistration(); setHere((await r?.pushManager.getSubscription())?.endpoint ?? null) }, []); useEffect(() => { void look() }, [look])
  if (backend.mode === 'demo') return <Panel title="Email and phone reminders"><p className="text-muted">Not part of the demo. With your own account, PesaTrack can email you or send a notification while it is closed.</p></Panel>
  if (q.error) return <Panel title="Email and phone reminders"><Failed error={q.error} retry={() => q.refetch()} /></Panel>
  const r = q.data; if (!r) return <Panel title="Email and phone reminders"><Loading /></Panel>
  const s = r.sender, mine = r.devices.find(d => d.endpoint === here), run = async (f: () => Promise<unknown>, m: string) => { setBusy(true); try { await f(); toast(m) } catch (e) { toast((e as Error).message, true) } setBusy(false); void look() }
  const turnOn = () => run(async () => {
    if (await Notification.requestPermission() !== 'granted') throw new Error('Your browser is blocking notifications for this site')
    const reg = await navigator.serviceWorker.getRegistration(); if (!reg) throw new Error('This only works in the published app, not while developing'); await navigator.serviceWorker.ready
    await (await reg.pushManager.getSubscription())?.unsubscribe() // one made for an older key would never arrive
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(s!.push_key!) }).catch(() => { throw new Error('This browser could not set up notifications') }), k = sub.toJSON() as Json
    try { await act('device.add', { endpoint: k.endpoint, p256dh: k.keys.p256dh, auth: k.keys.auth, label: deviceName() }) } catch (e) { await sub.unsubscribe(); throw e }
  }, 'This device will get reminders')
  const remove = (d: Reminders['devices'][number]) => run(async () => { await act('device.remove', { id: d.id }); if (d.endpoint === here) await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe() }, 'Device removed')
  return <Panel title="Email and phone reminders">
    {!s ? <p className="rounded-xl bg-warn-soft p-3 text-sm font-semibold text-warn">Nothing is set up to send these yet, so none will arrive. The README explains how to set up the sender.</p> : !s.running && <p role="alert" className="mb-4 rounded-xl bg-neg-soft p-3 text-sm font-semibold text-neg">The sender last ran on {stamp(s.at)} and seems to have stopped. Reminders will not arrive until it runs again.</p>}
    {s && <div className="space-y-5"><p className="text-sm text-muted">At most one message a day, listing what is new. Amounts are left out, but names can appear, such as a borrower's or a bill's.</p>
      {s.email ? <label className="flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-(--brand)" disabled={busy} checked={r.email} onChange={e => run(() => act('reminders.save', { email: e.target.checked, hour: r.hour }), 'Saved')} /><span><b>Email me</b><span className="block text-sm break-words text-muted">Only to {email ?? 'the address you sign in with'}, through the email service set up for this app.</span></span></label> : <p className="text-sm text-muted">Email is not set up in the sender.</p>}
      <div>{!s.push_key ? <p className="text-sm text-muted">Phone notifications are not set up in the sender.</p> : <><b>Notifications on your devices</b>{r.devices.length > 0 && <ul className="my-2 divide-y divide-line">{r.devices.map(d => <li key={d.id} className="flex items-center justify-between gap-3 py-2"><span>{d.label}{d === mine && ' (this one)'}<span className="block text-sm text-muted">Added {day(d.created_at)}</span></span><Button small look="quiet" disabled={busy} onClick={() => remove(d)}>Remove</Button></li>)}</ul>}
        {!mine && (canPush() ? <><p className="mb-2 text-sm text-muted">They can show on a locked screen, and keep arriving after you sign out until you remove the device.</p><Button disabled={busy} onClick={turnOn}>Turn on for this device</Button></> : <p className="text-sm text-muted">{iPhone() ? 'On iPhone or iPad, add PesaTrack to your Home Screen first, then open it from there.' : 'This browser cannot receive them.'}</p>)}</>}</div>
      {(r.email || r.devices.length > 0) && <div><label htmlFor="rh" className="mb-1 block font-semibold">Send from</label><select id="rh" className="input !w-auto" disabled={busy} value={r.hour} onChange={e => run(() => act('reminders.save', { email: r.email, hour: Number(e.target.value) }), 'Saved')}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourName(h)}</option>)}</select>
        <div className="mt-4 flex flex-wrap items-center gap-3"><Button disabled={busy || r.testing} onClick={() => run(() => act('reminders.test', {}), 'A test is on its way. It can take 15 minutes.')}>{r.testing ? 'Test waiting to be sent' : 'Send me a test'}</Button>{r.last_ok && <span className="text-sm text-muted">Last sent without a problem: {stamp(r.last_ok)}</span>}</div>{r.last_error && <p className="mt-2 text-sm font-semibold text-neg">Last try failed. {r.last_error}</p>}</div>}
    </div>}</Panel>
}
