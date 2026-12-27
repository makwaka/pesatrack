// Web Push message encryption (RFC 8291) and sender identity (RFC 8292), using only standard web crypto.
export interface Device { id: string; endpoint: string; p256dh: string; auth: string }
export interface Vapid { publicKey: string; privateKey: string; subject: string }
type Bytes = Uint8Array<ArrayBuffer>
export const unb64 = (s: string): Bytes => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')), o = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i); return o }
export const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const text = (s: string) => new TextEncoder().encode(s) as Bytes
const join = (...xs: Uint8Array[]): Bytes => { const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let at = 0; for (const x of xs) { o.set(x, at); at += x.length } return o }
const hkdf = async (salt: Bytes, ikm: Bytes, info: Bytes, n: number): Promise<Bytes> => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8))

export async function encrypt(body: string, d: Pick<Device, 'p256dh' | 'auth'>): Promise<Bytes> {
  const theirs = unb64(d.p256dh), auth = unb64(d.auth), curve = { name: 'ECDH', namedCurve: 'P-256' }, pair = await crypto.subtle.generateKey(curve, true, ['deriveBits']) as CryptoKeyPair, ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, curve, false, []) }, pair.privateKey, 256)), ikm = await hkdf(auth, shared, join(text('WebPush: info\0'), theirs, ours), 32), salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, text('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']), iv = await hkdf(salt, ikm, text('Content-Encoding: nonce\0'), 12)
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text(body), new Uint8Array([2])))); return join(salt, new Uint8Array([0, 0, 16, 0, 65]), ours, sealed)
}
export async function identity(endpoint: string, v: Vapid, now = Date.now()) {
  const pub = unb64(v.publicKey), jwk = { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33, 65)), d: v.privateKey, ext: true }, key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const head = b64(text(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' + b64(text(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject })))
  return `vapid t=${head}.${b64(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text(head))))}, k=${v.publicKey}`
}
/** 'gone' means the browser dropped the subscription, so the device should be forgotten. */
export async function push(d: Device, message: object, v: Vapid, get: typeof fetch): Promise<'sent' | 'gone' | string> {
  const r = await get(d.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/octet-stream', 'content-encoding': 'aes128gcm', ttl: '43200', urgency: 'normal', authorization: await identity(d.endpoint, v) }, body: await encrypt(JSON.stringify(message), d) })
  return r.ok ? 'sent' : r.status === 404 || r.status === 410 ? 'gone' : `the push service answered ${r.status}`
}
