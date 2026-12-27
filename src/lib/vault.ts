// Entries made without a connection. Everything here is encrypted: the browser's storage never holds a readable amount, name or account.
// A public key locks new entries, so saving one needs no PIN. Only the PIN opens the matching private key that reads them back.
import { store } from './idb'
import type { Json } from './types'

const kv = store('pesatrack-offline'), ROUNDS = 600_000, text = new TextEncoder(), rsa = { name: 'RSA-OAEP', hash: 'SHA-256' }
type Buf = Uint8Array<ArrayBuffer>
interface Sealed { k: Buf; iv: Buf; d: Buf }
interface Meta { v: 1; salt: Buf; rounds: number; iv: Buf; priv: Buf; pub: JsonWebKey; fails: number; until: number }
interface Stored { at: number; stuck: boolean; box: Sealed }
export interface Entry { id: string; action: string; p: Json; label: string; amount?: string; cur?: string; error?: string }
/** Names and categories for the offline form. Balances are never included. */
export interface Snapshot { base: string; accounts: { id: string; name: string; currency: string }[]; categories: { id: string; name: string; class: string; group?: string }[]; investments: { id: string; name: string; currency: string }[] }
export interface VaultState { user: string | null; on: boolean; unlocked: boolean; waiting: { id: string; at: number; stuck: boolean; entry?: Entry }[]; sending: boolean }

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n)) as Buf
async function pinKey(pin: string, salt: Buf, iterations: number) { return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, await crypto.subtle.importKey('raw', text.encode(pin.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) }
async function seal(pub: JsonWebKey, x: unknown): Promise<Sealed> { const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']), iv = random(12), to = await crypto.subtle.importKey('jwk', pub, rsa, false, ['encrypt']); return { iv, d: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text.encode(JSON.stringify(x)))), k: new Uint8Array(await crypto.subtle.encrypt(rsa, to, await crypto.subtle.exportKey('raw', key))) } }
async function unseal<T>(priv: CryptoKey, s: Sealed): Promise<T> { const key = await crypto.subtle.importKey('raw', await crypto.subtle.decrypt(rsa, priv, s.k), 'AES-GCM', false, ['decrypt']); return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv }, key, s.d))) }
export function weakPin(pin: string) { if (pin.length < 6) return 'Use at least 6 characters'; if (/^(.)\1+$/.test(pin) || '01234567890'.includes(pin) || '09876543210'.includes(pin)) return 'That is too easy to guess' }

let state: VaultState = { user: null, on: false, unlocked: false, waiting: [], sending: false }, meta: Meta | null = null, priv: CryptoKey | null = null
const open = new Map<string, Entry>(), heard = new Set<() => void>(), channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('pesatrack-offline')
const emit = (x: Partial<VaultState> = {}) => { state = { ...state, ...x }; heard.forEach(f => f()) }
const key = (id: string) => `q:${state.user}:${id}`
async function refresh(tell = false) {
  if (!state.user) return emit({ on: false, unlocked: false, waiting: [] }); const user = state.user, pre = `q:${user}:`, rows = await Promise.all((await kv.keys()).filter(k => k.startsWith(pre)).map(async k => [k.slice(pre.length), await kv.get<Stored>(k)] as const))
  if (priv) for (const [id, r] of rows) if (r && !open.has(id)) open.set(id, await unseal<Entry>(priv, r.box)); if (state.user !== user) return
  emit({ on: !!meta, unlocked: !!priv, waiting: rows.filter(r => r[1]).map(([id, r]) => ({ id, at: r!.at, stuck: r!.stuck, entry: open.get(id) })).sort((a, b) => a.at - b.at) }); if (tell) channel?.postMessage(1)
}
if (channel) { channel.onmessage = async () => { if (state.user) { meta = await kv.get<Meta>('meta:' + state.user) ?? null; if (priv) open.clear(); await refresh() } }; (channel as any).unref?.() }
const openKey = async (pin: string, m: Meta) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: m.iv }, await pinKey(pin, m.salt, m.rounds), m.priv))
const wrap = async (pin: string, raw: Buf) => { const salt = random(16), iv = random(12); return { salt, iv, rounds: ROUNDS, priv: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await pinKey(pin, salt, ROUNDS), raw)) as Buf } }
const put = async (e: Entry, at: number) => { open.set(e.id, e); await kv.set(key(e.id), { at, stuck: !!e.error, box: await seal(meta!.pub, e) } satisfies Stored) }

export const vault = {
  state: () => state, subscribe: (f: () => void) => { heard.add(f); return () => { heard.delete(f) } },
  /** Whose entries to look at. Another person signing in on this device never sees them. */
  async use(user: string | null) { if (state.user === user && (!user || meta)) return; if (state.user !== user) { priv = null; open.clear() } state = { ...state, user }; meta = user ? await kv.get<Meta>('meta:' + user) ?? null : null; await refresh() },
  async create(pin: string) {
    const weak = weakPin(pin); if (weak) throw new Error(weak); if (!state.user) throw new Error('Sign in first'); if (meta) throw new Error('Offline entry is already on')
    const pair = await crypto.subtle.generateKey({ ...rsa, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']), raw = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
    const m: Meta = { v: 1, pub: await crypto.subtle.exportKey('jwk', pair.publicKey), fails: 0, until: 0, ...await wrap(pin, raw) }; await kv.set('meta:' + state.user, m); meta = m; priv = await crypto.subtle.importKey('pkcs8', raw, rsa, false, ['decrypt']); raw.fill(0); await refresh(true)
  },
  /** Wrong guesses make the next one wait longer, up to an hour. */
  async unlock(pin: string) {
    const m = meta && await kv.get<Meta>('meta:' + state.user); if (!m) throw new Error('Offline entry is not turned on here'); const wait = m.until - Date.now(); if (wait > 0) throw new Error(`Too many wrong tries. Wait ${wait > 60_000 ? `${Math.ceil(wait / 60_000)} minutes` : `${Math.ceil(wait / 1000)} seconds`}.`)
    // Counted before trying, so closing the page does not give a free guess.
    const fails = m.fails + 1; await kv.set('meta:' + state.user, { ...m, fails, until: fails >= 5 ? Date.now() + Math.min(3_600_000, 30_000 * 2 ** (fails - 5)) : 0 })
    let raw: Buf; try { raw = await openKey(pin, m) } catch { throw new Error('That PIN is not right') }
    meta = { ...m, fails: 0, until: 0 }; await kv.set('meta:' + state.user, meta); priv = await crypto.subtle.importKey('pkcs8', raw, rsa, false, ['decrypt']); raw.fill(0); await refresh()
  },
  async changePin(old: string, pin: string) { const weak = weakPin(pin); if (weak) throw new Error(weak); await vault.unlock(old); const raw = await openKey(old, meta!); meta = { ...meta!, ...await wrap(pin, raw) }; raw.fill(0); await kv.set('meta:' + state.user, meta); await refresh(true) },
  lock() { priv = null; open.clear(); void refresh() },
  /** Turns it off and deletes everything it kept, waiting entries included. */
  async clear() { const u = state.user; if (!u) return; for (const k of await kv.keys()) if (k === 'meta:' + u || k === 'snap:' + u || k.startsWith(`q:${u}:`)) await kv.del(k); meta = null; priv = null; open.clear(); await refresh(true) },
  async saveSnapshot(s: Snapshot) { if (meta && state.user) await kv.set('snap:' + state.user, await seal(meta.pub, s)) },
  async snapshot(): Promise<Snapshot | null> { const s = priv && await kv.get<Sealed>('snap:' + state.user); return s ? unseal<Snapshot>(priv!, s) : null },
  async add(e: Entry) { if (!meta) throw new Error('Offline entry is not turned on here'); await put(e, Date.now()); await refresh(true) },
  async remove(id: string) { await kv.del(key(id)); open.delete(id); await refresh(true) },
  async retry(id: string) { const e = open.get(id), at = state.waiting.find(w => w.id === id)?.at; if (e && at) { await put({ ...e, error: undefined }, at); await refresh(true) } },
  /** Sends what is waiting, oldest first. Each entry keeps the id it was given when it was made, so sending it twice cannot save it twice. */
  async send(act: (action: string, p: Json) => Promise<Json>): Promise<{ sent: number; refused: number }> {
    const out = { sent: 0, refused: 0 }, user = state.user; if (state.sending || !user || !state.waiting.some(w => w.entry && !w.stuck)) return out; emit({ sending: true })
    const work = async () => { for (const w of [...state.waiting]) { const e = w.entry; if (!e || w.stuck) continue; if (state.user !== user) break; if (!await kv.get(key(e.id))) { open.delete(e.id); continue }
      try { await act(e.action, { ...e.p, client_id: e.id }); await kv.del(key(e.id)); open.delete(e.id); out.sent++ }
      catch (x) { if (!refusal(x)) break; await put({ ...e, error: (x as Error).message }, w.at); out.refused++ } } } // anything but a clear "no" is tried again later
    try { if (globalThis.navigator?.locks) await navigator.locks.request('pesatrack-send', work); else await work() } finally { emit({ sending: false }); await refresh(true) }
    return out
  },
}
/** The database understood the entry and said no, as opposed to a lost connection or an expired sign-in. */
export const refusal = (x: unknown) => /^(P0001|2[23]\w{3})$/.test(String((x as { code?: string })?.code ?? ''))
