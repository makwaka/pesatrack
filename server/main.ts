// The Supabase Edge Function. Built into supabase/functions/send-reminders/index.js by `npm run build:reminders`.
import { runReminders, type Rpc } from './reminders'
declare const Deno: { env: { get(k: string): string | undefined }; serve(f: (r: Request) => Promise<Response>): void }
const env = (k: string) => Deno.env.get(k)?.trim() || undefined
const same = async (a: string, b: string) => { const h = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), [x, y] = [await h(a), await h(b)]; let d = 0; x.forEach((v, i) => { d |= v ^ y[i] }); return d === 0 }
Deno.serve(async req => {
  const secret = env('REMINDER_SECRET'); if (!secret || secret.length < 24) return new Response('Set REMINDER_SECRET to at least 24 characters', { status: 503 })
  if (req.method !== 'POST' || !await same(req.headers.get('x-reminder-secret') ?? '', secret)) return new Response('Not allowed', { status: 401 })
  const url = env('SUPABASE_URL')!, keys = env('SUPABASE_SECRET_KEYS'), key = keys ? JSON.parse(keys).default as string : env('SUPABASE_SERVICE_ROLE_KEY')!
  const rpc: Rpc = async (fn, args = {}) => { const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json', ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify(args) }); if (!r.ok) throw new Error(`${fn} answered ${r.status}`); return r.status === 204 ? null : r.json() }
  const pub = env('VAPID_PUBLIC_KEY'), priv = env('VAPID_PRIVATE_KEY'), subject = env('VAPID_SUBJECT')
  try { return Response.json(await runReminders({ resendKey: env('RESEND_API_KEY'), from: env('REMINDER_FROM'), appUrl: env('APP_URL'), vapid: pub && priv && subject ? { publicKey: pub, privateKey: priv, subject } : undefined }, rpc)) }
  catch (e) { console.error((e as Error).message); return new Response('Failed', { status: 500 }) }
})
