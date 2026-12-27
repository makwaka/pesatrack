import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Bootstrap, Json } from './types'
import type { FileStore } from './files'
import { store } from './idb'

/** Every screen talks to named database functions through this. Supabase and the on-device preview run the same SQL. */
export interface Backend {
  mode: 'cloud' | 'preview' | 'demo'
  files: FileStore
  close?(): Promise<void>
  read<T>(fn: string, args?: Json): Promise<T>
  act(action: string, p: Json, dryRun?: boolean): Promise<Json>
}
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
export const supabase: SupabaseClient | null = url && key ? createClient(url, key) : null
/** Unencrypted browser storage, so it exists only while developing and never in a production build. */
export const previewAvailable = import.meta.env.DEV

export const offlineError = (m: string) => /failed to fetch|networkerror|load failed|no connection/i.test(m)
export const plainError = (m: string) => offlineError(m) ? 'No connection. Check your internet and try again. Trying again will not save it twice.' : m

export function cloudBackend(sb: SupabaseClient): Backend {
  const rpc = async (fn: string, args: Json) => {
    const { data, error } = await sb.rpc(fn, args)
    if (error) throw Object.assign(new Error(plainError(error.message)), { code: error.code })
    return data
  }
  // Every file sits in a private folder named after its owner, and the database refuses anyone else.
  const bucket = sb.storage.from('documents'), path = async (id: string) => { const { data } = await sb.auth.getSession(); if (!data.session) throw new Error('Sign in first'); return `${data.session.user.id}/${id}` }, ok = <T>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(plainError(r.error.message)); return r.data as T }
  const files: FileStore = { put: async (id, b) => { ok(await bucket.upload(await path(id), b, { contentType: b.type, cacheControl: '0' })) }, get: async id => ok(await bucket.download(await path(id))), remove: async id => { ok(await bucket.remove([await path(id)])) } }
  return { mode: 'cloud', files, read: (fn, args = {}) => rpc(fn, args), act: (action, p, dry_run = false) => rpc('execute_action', { action, p, dry_run }) }
}

/** The demo keeps files in memory. The preview keeps them beside its database, unencrypted, for made-up files only. */
function localFiles(mode: 'preview' | 'demo'): FileStore {
  if (import.meta.env.DEV && mode === 'preview') { const s = store(PREVIEW_DB + '-files'); return { put: async (id, b) => { await s.set(id, b) }, get: async id => await s.get<Blob>(id) ?? missing(), remove: async id => { await s.del(id) } } }
  const m = new Map<string, Blob>(); return { put: async (id, b) => { m.set(id, b) }, get: async id => m.get(id) ?? missing(), remove: async id => { m.delete(id) } }
}
const missing = (): never => { throw new Error('That file is no longer here') }

const LOCAL_USER = '00000000-0000-4000-8000-000000000001', PREVIEW_DB = 'pesatrack-preview'
/** The app's own database, running inside the browser. With no store it lives in memory only and is gone when the page closes. */
async function openLocal(mode: 'preview' | 'demo', store?: string): Promise<Backend> {
  const { PGlite } = await import('@electric-sql/pglite')
  const files = import.meta.glob('/supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: false }) as Record<string, () => Promise<string>>
  const shim = (await import('./local-shim.sql?raw')).default
  const db = await PGlite.create(store)
  await db.exec('create schema if not exists preview; create table if not exists preview.applied (name text primary key)')
  const done = new Set((await db.query<{ name: string }>('select name from preview.applied')).rows.map(r => r.name))
  const step = async (name: string, sql: string, after = '') => {
    if (done.has(name)) return
    await db.transaction(async t => { await t.exec(sql + '\n' + after); await t.query('insert into preview.applied values ($1)', [name]) })
  }
  await step('shim', shim, `insert into auth.users values ('${LOCAL_USER}', 'local');`)
  for (const f of Object.keys(files).sort()) await step(f, await files[f]())
  const call = (q: string, args: any[]) => db.transaction(async t => {
    await t.query(`select set_config('request.jwt.claim.sub', $1, true)`, [LOCAL_USER])
    await t.exec('set local role authenticated')
    return (await t.query<{ r: any }>(q, args)).rows[0].r
  })
  return {
    mode, files: localFiles(mode), close: () => db.close(),
    read: (fn, args = {}) => {
      if (!/^[a-z_]+$/.test(fn)) throw new Error('Bad function name')
      const k = Object.keys(args)
      return call(`select public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`).join(', ')}) r`, k.map(n => typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]))
    },
    act: async (action, p, dry = false) => {
      const r = await call('select public.execute_action($1, $2::jsonb, $3) r', [action, JSON.stringify(p), dry])
      if (!dry && store) await db.syncToFs() // a save is only a save once it is on disk
      return r
    },
  }
}
let preview: Promise<Backend> | null = null
export function previewBackend(): Promise<Backend> {
  return (preview ??= openPreview().catch(e => { preview = null; throw e }))
}
async function openPreview(): Promise<Backend> {
  if (!import.meta.env.DEV) throw new Error('Not available') // lets the build drop everything below
  // Two copies of the database on one store would overwrite each other. The lock lasts until this page closes.
  await new Promise<void>((ok, no) => navigator.locks.request(PREVIEW_DB, { ifAvailable: true }, l => l ? (ok(), new Promise(() => {})) : no(new Error('it is already open in another tab. Close that one and try again.'))).catch(no))
  const api = await openLocal('preview', 'idb://' + PREVIEW_DB)
  Object.assign(window, { pesatrackPreview: api }) // for checking figures from the console while developing
  return api
}
/** Made-up records in a separate, memory-only database. It has no connection to the user's account. */
export async function demoBackend(progress: (share: number) => void): Promise<Backend> {
  const [api, { seedDemo }] = await Promise.all([openLocal('demo'), import('./demo')]), boot = await api.read<Bootstrap>('get_bootstrap')
  await seedDemo((a, p) => api.act(a, { client_id: crypto.randomUUID(), ...p }), boot.today, boot.categories, progress)
  return api
}
