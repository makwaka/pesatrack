// Sends each person their own reminders, by email and push. It uses the same rules as the Notifications page.
// It never contacts anyone else, never includes an amount, and changes no financial record.
import { buildNotices, prefsOf } from '../src/lib/agenda'
import { alerts } from '../src/lib/insights'
import { allocate, holdings, planning } from '../src/lib/wealth'
import { push, type Device, type Vapid } from './webpush'

export interface Env { resendKey?: string; from?: string; appUrl?: string; vapid?: Vapid }
export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<any>
interface Due { user_id: string; test: boolean; today: string; email: string | null; devices: Device[] }
interface Item { key: string; title: string; urgent?: boolean }

export function noticesFrom(f: any): Item[] {
  const prefs = prefsOf(f.profile.notify), plan = planning(f.profile.planning), hs = holdings(plan.allocation, { investments: f.investments, accounts: f.accounts, assets: f.assets })
  const extra = alerts({ today: f.today, first: f.first, prefs, plan: plan.allocation, accounts: f.accounts, assets: f.assets, investments: f.investments, flows: f.flows, txns: f.txns, slices: allocate(hs, plan.allocation.targets), holdings: hs })
  return buildNotices({ today: f.today, prefs, extra, state: f.state, schedules: f.schedules, loans: f.loans, debts: f.debts, investments: f.investments, goals: f.goals, budgets: f.budgets }).filter(n => !n.read)
}
const html = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
export function compose(items: Item[], appUrl: string, test: boolean) {
  const url = appUrl.replace(/\/$/, '') + '/notifications', shown = items.slice(0, 10), more = items.length - shown.length, subject = test ? 'Your PesaTrack reminders are working' : items.length === 1 ? 'PesaTrack: something needs your attention' : `PesaTrack: ${items.length} things need your attention`
  const intro = test ? 'This is the test you asked for. Your real reminders will arrive like this.' : 'Amounts are left out on purpose. Open PesaTrack to see them.', end = 'You get this because you turned on email reminders. Turn them off in PesaTrack under Notifications.'
  const lines = [...shown.map(x => x.title), ...(more > 0 ? [`And ${more} more`] : [])]
  return { subject, text: [...(test ? [] : lines.map(x => '- ' + x)), '', intro, url, '', end].join('\n').trim(),
    html: `<div style="font-family:sans-serif;font-size:16px;line-height:1.5;color:#0f172a;max-width:520px"><p style="font-size:20px;font-weight:700">${html(subject)}</p>${test ? '' : `<ul style="padding-left:20px">${lines.map(x => `<li>${html(x)}</li>`).join('')}</ul>`}<p>${intro}</p><p><a href="${html(url)}" style="display:inline-block;background:#047857;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Open PesaTrack</a></p><p style="font-size:13px;color:#64748b">${end}</p></div>` }
}
export async function runReminders(env: Env, rpc: Rpc, get: typeof fetch = fetch) {
  const mail = !!(env.resendKey && env.from && env.appUrl), v = env.vapid; await rpc('reminder_status', { p_email: mail, p_push_key: v?.publicKey ?? null }); if (!mail && !v) return { people: 0, sent: 0, failed: 0 }
  const due: Due[] = await rpc('reminder_due'), out = { people: due.length, sent: 0, failed: 0 }
  for (const u of due) {
    const done: string[] = [], gone: string[] = [], bad: string[] = []
    try {
      let all: Item[], sent = new Set<string>(); if (u.test) all = [{ key: 'test', title: 'Your PesaTrack reminders are working' }]; else { const f = await rpc('reminder_feed', { p_user: u.user_id }); all = noticesFrom(f); sent = new Set(f.sent) }
      // Each way of sending keeps its own list, so a failed email is tried again without repeating the push.
      const forMail = u.email && mail ? all.filter(x => !sent.has('e:' + x.key)) : [], forPush = u.devices.length && v ? all.filter(x => !sent.has('p:' + x.key)) : []
      if (forMail.length) { try {
        const id = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode([u.user_id, u.today, u.test ? Date.now() : '', ...forMail.map(x => x.key)].join('|'))))].map(b => b.toString(16).padStart(2, '0')).join('')
        const r = await get('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${env.resendKey}`, 'content-type': 'application/json', 'idempotency-key': id }, body: JSON.stringify({ from: env.from, to: [u.email], ...compose(forMail, env.appUrl!, u.test) }) })
        if (r.ok) done.push(...forMail.map(x => 'e:' + x.key)); else bad.push(`Email: the provider answered ${r.status}`) } catch { bad.push('Email: the provider could not be reached') } }
      if (forPush.length) { let ok = false; const message = { title: forPush.length === 1 ? forPush[0].title : `${forPush.length} things need your attention`, body: forPush.length === 1 ? 'Open PesaTrack for details' : forPush.slice(0, 3).map(x => x.title).join('\n'), url: '/notifications' }
        for (const d of u.devices) { const r = await push(d, message, v!, get).catch(() => 'the push service could not be reached'); if (r === 'sent') ok = true; else if (r === 'gone') gone.push(d.id); else bad.push(`Push: ${r}`) } if (ok) done.push(...forPush.map(x => 'p:' + x.key)) }
    } catch { bad.push('Your reminders could not be prepared') }
    if (done.length) out.sent++; if (bad.length) out.failed++
    await rpc('reminder_done', { p_user: u.user_id, p_keys: u.test ? [] : done, p_error: bad.length ? [...new Set(bad)].join('. ').slice(0, 300) : null, p_gone: gone })
  }
  return out
}
