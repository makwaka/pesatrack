// A stand-in for Supabase's web API (sign-in + database functions) backed by embedded Postgres.
// It lets the real supabase-js sign-in path be exercised without a project. Not a test of Supabase itself.
import { createServer } from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
const db = new PGlite(); await db.exec(readFileSync('src/lib/local-shim.sql', 'utf8'))
await db.exec(`create table auth.mfa_factors (id uuid primary key, user_id uuid, status text);
  create schema storage; grant usage on schema storage to authenticated; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text); alter table storage.objects enable row level security; grant select, insert, delete on storage.objects to authenticated;
  create function storage.foldername(n text) returns text[] language sql immutable as $$ select (string_to_array(n,'/'))[1:array_length(string_to_array(n,'/'),1)-1] $$; grant execute on function storage.foldername to authenticated;`)
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))
const users = new Map(), log = [], blobs = new Map()
const code32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', totp = (secret, step) => { let bits = ''; for (const c of secret) bits += code32.indexOf(c).toString(2).padStart(5, '0'); const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))), n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(step)); const h = createHmac('sha1', key).update(n).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0') }
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const pub = u => ({ id: u.id, email: u.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString(), factors: (u.factors ?? []).map(({ secret, ...f }) => f) })
const session = (u, aal = 'aal1') => { const exp = Math.floor(Date.now() / 1000) + 3600; return { access_token: `${b64({ alg: 'none' })}.${b64({ sub: u.id, exp, role: 'authenticated', aal, amr: [{ method: 'password', timestamp: exp - 3600 }] })}.x`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: `r-${aal}-${u.id}`, user: pub(u) } }
createServer(async (q, r) => {
  const send = (s, o) => { r.writeHead(s, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); r.end(o === undefined ? '' : JSON.stringify(o)) }
  if (q.method === 'OPTIONS') return send(204)
  const parts = []; for await (const c of q) parts.push(c); const raw = Buffer.concat(parts), json = /json/.test(q.headers['content-type'] ?? ''), body = raw.length && json ? JSON.parse(raw) : {}, u = new URL(q.url, 'http://x'), p = u.pathname; log.push(`${q.method} ${p}${u.search}`)
  if (p === '/log') return send(200, log)
  if (p === '/sender') { await db.query('select public.reminder_status(true, $1)', [body.key]); return send(200, {}) } // pretends the reminder sender has run
  let claims = {}; try { claims = JSON.parse(Buffer.from(q.headers.authorization.split('.')[1], 'base64url')) } catch {}
  const me = [...users.values()].find(x => x.id === claims.sub), as = f => db.transaction(async t => { await t.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [claims.sub ?? '', JSON.stringify(claims)]); await t.exec(`set local role ${claims.sub ? 'authenticated' : 'anon'}`); return f(t) })
  if (p === '/auth/v1/user') return me ? send(200, pub(me)) : send(401, { msg: 'no user' })
  if (p.startsWith('/auth/v1/factors')) {
    if (!me) return send(401, { msg: 'no user' }); const [, , , , id, what] = p.split('/'), f = me.factors?.find(f => f.id === id)
    if (!id) { const secret = [...randomBytes(32)].map(b => code32[b & 31]).join(''), n = { id: randomUUID(), friendly_name: body.friendly_name, factor_type: 'totp', status: 'unverified', created_at: new Date().toISOString(), secret }; (me.factors ??= []).push(n); await db.query('insert into auth.mfa_factors values ($1,$2,$3)', [n.id, me.id, n.status]); return send(200, { id: n.id, type: 'totp', friendly_name: n.friendly_name, totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M1 1h3v3H1zM6 1h3v3H6zM1 6h3v3H1z"/></svg>', secret, uri: 'otpauth://totp/x?secret=' + secret } }) }
    if (!f) return send(404, { code: 'mfa_factor_not_found', msg: 'Factor not found' })
    if (what === 'challenge') return send(200, { id: randomUUID(), type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 })
    if (what === 'verify') { const s = Math.floor(Date.now() / 30000); if (![s - 1, s, s + 1].some(x => totp(f.secret, x) === body.code)) return send(422, { code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }); f.status = 'verified'; await db.query('update auth.mfa_factors set status = $2 where id = $1', [id, f.status]); return send(200, session(me, 'aal2')) }
    if (q.method === 'DELETE') { if (f.status === 'verified' && claims.aal !== 'aal2') return send(422, { code: 'insufficient_aal', msg: 'AAL2 required' }); me.factors = me.factors.filter(x => x !== f); await db.query('delete from auth.mfa_factors where id = $1', [id]); return send(200, { id }) }
  }
  if (p.startsWith('/storage/v1/object/')) {
    const name = decodeURIComponent(p.replace(/^\/storage\/v1\/object\/(authenticated\/)?documents\/?/, ''))
    try {
      if (q.method === 'POST') { let data = raw, type = q.headers['content-type']; if (/multipart/.test(type)) { const f = [...(await new Response(raw, { headers: { 'content-type': type } }).formData()).values()].find(x => typeof x !== 'string'); data = Buffer.from(await f.arrayBuffer()); type = f.type } await as(t => t.query(`insert into storage.objects (bucket_id, name) values ('documents', $1)`, [name])); blobs.set(name, { data, type }); return send(200, { Id: randomUUID(), Key: 'documents/' + name }) }
      if (q.method === 'GET') { const ok = (await as(t => t.query('select 1 from storage.objects where name = $1', [name]))).rows.length; if (!ok) return send(400, { statusCode: '404', error: 'not_found', message: 'Object not found' }); const b = blobs.get(name); r.writeHead(200, { 'content-type': b.type, 'access-control-allow-origin': '*' }); return r.end(b.data) }
      if (q.method === 'DELETE') { const gone = (await as(t => t.query('delete from storage.objects where name = any($1) returning name', [body.prefixes]))).rows; gone.forEach(g => blobs.delete(g.name)); return send(200, gone) }
    } catch (e) { return send(400, { statusCode: '403', error: 'Unauthorized', message: e.message }) }
  }
  if (p === '/auth/v1/signup') { if (users.has(body.email)) return send(422, { code: 'user_already_exists', msg: 'User already registered' }); const x = { id: randomUUID(), email: body.email, pw: body.password }; users.set(x.email, x); await db.query('insert into auth.users values ($1,$2)', [x.id, x.email]); return send(200, session(x)) }
  if (p === '/auth/v1/token') { const x = body.refresh_token ? [...users.values()].find(x => body.refresh_token.endsWith(x.id)) : users.get(body.email); return x && (body.refresh_token || x.pw === body.password) ? send(200, session(x, body.refresh_token?.startsWith('r-aal2') && x.factors?.some(f => f.status === 'verified') ? 'aal2' : 'aal1')) : send(400, { code: 'invalid_credentials', msg: 'Invalid login credentials' }) }
  if (p === '/auth/v1/recover') return send(200, {})
  if (p === '/auth/v1/logout') return send(204)
  if (p.startsWith('/rest/v1/rpc/')) {
    const fn = p.slice(13); if (!/^[a-z_]+$/.test(fn)) return send(404, {})
    const k = Object.keys(body)
    try { send(200, await as(async t => (await t.query(`select public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`)}) r`, k.map(n => body[n] && typeof body[n] === 'object' ? JSON.stringify(body[n]) : body[n]))).rows[0].r)) } catch (e) { send(400, { code: e.code, message: e.message, details: null, hint: null }) }
    return
  }
  send(404, { message: 'not found' })
}).listen(54321, '127.0.0.1', () => console.log('ready'))
