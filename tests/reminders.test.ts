import { describe, expect, it } from 'vitest'
import { createECDH, createPublicKey, randomBytes, verify } from 'node:crypto'
import * as webpush from 'web-push'
// @ts-expect-error: no types. An independent implementation, to check ours against.
import ece from 'http_ece'
import { encrypt, identity, unb64 } from '../server/webpush'
import { compose, runReminders, type Rpc } from '../server/reminders'
import { newDb, newUser } from './harness'

const device = () => { const e = createECDH('prime256v1'); e.generateKeys(); const auth = randomBytes(16); return { e, auth, d: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: e.getPublicKey('base64url'), auth: auth.toString('base64url'), label: 'Phone' } } }
const open = (body: Uint8Array, x: ReturnType<typeof device>) => ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: x.e, authSecret: x.auth }).toString()
describe('push messages', () => {
  it('can be opened by the browser they were made for, and only that one', async () => { const a = device(), b = device(), m = await encrypt('Habari — é', a.d); expect(open(m, a)).toBe('Habari — é'); expect(() => open(m, b)).toThrow() })
  it('carries a sender identity that checks out', async () => {
    const k = webpush.generateVAPIDKeys(), h = await identity('https://web.push.apple.com/x', { ...k, subject: 'mailto:me@example.com' }), [, t] = /t=([^,]+), k=/.exec(h)!, [a, b, s] = t.split('.'), p = unb64(k.publicKey), key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: Buffer.from(p.slice(1, 33)).toString('base64url'), y: Buffer.from(p.slice(33)).toString('base64url') } })
    expect(verify('sha256', Buffer.from(a + '.' + b), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true); expect(JSON.parse(Buffer.from(b, 'base64url').toString()).aud).toBe('https://web.push.apple.com')
  })
})
describe('sending', () => {
  it('sends once a day, retries only what failed, leaves out amounts, and forgets dead devices', async () => {
    const db = await newDb(), u = await newUser(db), today = (await u.read('get_bootstrap')).today as string, a = await u.bank('50000'), k = webpush.generateVAPIDKeys(), good = device(), dead = device()
    await u.act('loan.create', { person_name: 'Ali <b>', amount: '43210', source: 'account', account_id: a, date: today, promised_date: today }); await u.act('reminders.save', { email: true, hour: 0 }); await u.act('device.add', good.d); await u.act('device.add', { ...dead.d, endpoint: 'https://fcm.googleapis.com/fcm/send/dead' })
    const rpc: Rpc = (fn, args = {}) => db.transaction(async t => { await t.exec('set local role service_role'); const n = Object.keys(args); return (await t.query<any>(`select public.${fn}(${n.map((x, i) => `${x} => $${i + 1}`)}) r`, Object.values(args))).rows[0].r })
    const calls: { url: string; init: any }[] = []; let mail = 500; const net = (async (url: string, init: any) => { calls.push({ url, init }); return new Response(null, { status: url.includes('resend') ? mail : url.endsWith('dead') ? 410 : 201 }) }) as unknown as typeof fetch
    const env = { resendKey: 'rk', from: 'PesaTrack <r@example.com>', appUrl: 'https://app.example/', vapid: { ...k, subject: 'mailto:r@example.com' } }
    expect(await runReminders(env, rpc, net)).toEqual({ people: 1, sent: 1, failed: 1 }); expect(calls.length).toBe(3)
    const m = JSON.parse(calls[0].init.body); expect(m.to).toEqual([u.uid + '@test']); expect(m.text).toContain('Ali <b> is due to pay you today'); expect(m.html).toContain('Ali &#60;b&#62;'); expect(JSON.stringify(m)).not.toMatch(/43,?210|50,?000/)
    const p = JSON.parse(open(calls[1].init.body, good)); expect(p).toMatchObject({ title: 'Ali <b> is due to pay you today', url: '/notifications' })
    let g = await u.read('get_reminders'); expect(g.devices.length).toBe(1); expect(g.last_error).toBe('Email: the provider answered 500'); expect(g.sender).toMatchObject({ running: true, email: true, push_key: k.publicKey })
    calls.length = 0; expect((await runReminders(env, rpc, net)).people).toBe(0) // too soon to try again
    await db.exec(`update reminder_settings set tried_at = now() - interval '20 minutes'`); mail = 200; await runReminders(env, rpc, net); expect(calls.map(c => c.url)).toEqual(['https://api.resend.com/emails']); g = await u.read('get_reminders'); expect(g.last_error).toBeNull()
    await db.exec(`update reminder_settings set tried_on = tried_on - 1`); calls.length = 0; await runReminders(env, rpc, net); expect(calls).toEqual([]) // the same reminder is not repeated the next day
    await u.act('reminders.test', {}); await runReminders(env, rpc, net); expect(calls.length).toBe(2); expect(JSON.parse(calls[0].init.body).subject).toContain('working')
  })
  it('says it is not set up when it has no keys, and contacts nobody', async () => {
    const seen: any[] = [], r = await runReminders({}, async (fn, a) => { seen.push([fn, a]) }, (() => { throw new Error('should not be called') }) as any); expect(r.sent).toBe(0); expect(seen).toEqual([['reminder_status', { p_email: false, p_push_key: null }]]); expect(compose([{ key: 'a', title: 'x' }], 'https://a.b', false).text).toContain('https://a.b/notifications')
  })
})
