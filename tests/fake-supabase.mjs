// A stand-in for Supabase's web API (sign-in + database functions) backed by embedded Postgres.
// It lets the real supabase-js sign-in path be exercised without a project. Not a test of Supabase itself.
import { createServer } from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
const db = new PGlite(); await db.exec(readFileSync('src/lib/local-shim.sql', 'utf8'))
for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))
const users = new Map(), log = []
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
const session = u => { const exp = Math.floor(Date.now() / 1000) + 3600; return { access_token: `${b64({ alg: 'none' })}.${b64({ sub: u.id, exp, role: 'authenticated' })}.x`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r-' + u.id, user: { id: u.id, email: u.email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } } }
createServer(async (q, r) => {
  const send = (s, o) => { r.writeHead(s, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); r.end(o === undefined ? '' : JSON.stringify(o)) }
  if (q.method === 'OPTIONS') return send(204)
  let t = ''; for await (const c of q) t += c; const body = t ? JSON.parse(t) : {}, u = new URL(q.url, 'http://x'), p = u.pathname; log.push(`${q.method} ${p}${u.search}`)
  if (p === '/log') return send(200, log)
  if (p === '/auth/v1/signup') { if (users.has(body.email)) return send(422, { code: 'user_already_exists', msg: 'User already registered' }); const x = { id: randomUUID(), email: body.email, pw: body.password }; users.set(x.email, x); await db.query('insert into auth.users values ($1,$2)', [x.id, x.email]); return send(200, session(x)) }
  if (p === '/auth/v1/token') { const x = body.refresh_token ? [...users.values()].find(x => 'r-' + x.id === body.refresh_token) : users.get(body.email); return x && (body.refresh_token || x.pw === body.password) ? send(200, session(x)) : send(400, { code: 'invalid_credentials', msg: 'Invalid login credentials' }) }
  if (p === '/auth/v1/recover') return send(200, {})
  if (p === '/auth/v1/logout') return send(204)
  if (p.startsWith('/rest/v1/rpc/')) {
    const fn = p.slice(13); if (!/^[a-z_]+$/.test(fn)) return send(404, {})
    let sub = ''; try { sub = JSON.parse(Buffer.from(q.headers.authorization.split('.')[1], 'base64url')).sub ?? '' } catch {}
    const k = Object.keys(body)
    try { send(200, await db.transaction(async t => { await t.query(`select set_config('request.jwt.claim.sub',$1,true)`, [sub]); await t.exec(`set local role ${sub ? 'authenticated' : 'anon'}`); return (await t.query(`select public.${fn}(${k.map((n, i) => `${n} => $${i + 1}`)}) r`, k.map(n => body[n] && typeof body[n] === 'object' ? JSON.stringify(body[n]) : body[n]))).rows[0].r })) } catch (e) { send(400, { code: e.code, message: e.message, details: null, hint: null }) }
    return
  }
  send(404, { message: 'not found' })
}).listen(54321, '127.0.0.1', () => console.log('ready'))
