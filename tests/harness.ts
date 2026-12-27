import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

export async function newDb(before = '') {
  const db = new PGlite()
  await db.exec(readFileSync('src/lib/local-shim.sql', 'utf8') + before)
  for (const f of readdirSync('supabase/migrations').sort()) await db.exec(readFileSync('supabase/migrations/' + f, 'utf8'))
  return db
}
export type J = Record<string, any>
/** Acts as one signed-in user with only the rights a real browser would have. */
export async function newUser(db: PGlite) {
  const uid = randomUUID()
  await db.query('insert into auth.users values ($1, $2)', [uid, uid + '@test'])
  const sql = <T = any>(q: string, args: any[] = [], role = 'authenticated') => db.transaction(async t => {
    await t.query(`select set_config('request.jwt.claim.sub', $1, true)`, [role === 'anon' ? '' : uid])
    await t.exec(`set local role ${role}`)
    return (await t.query<T & J>(q, args)).rows
  })
  const act = async (action: string, p: J, clientId = randomUUID() as string): Promise<J> =>
    (await sql('select public.execute_action($1, $2::jsonb, false) r', [action, JSON.stringify({ ...p, client_id: clientId })]))[0].r
  const preview = async (action: string, p: J): Promise<J> => (await sql('select public.execute_action($1, $2::jsonb, true) r', [action, JSON.stringify(p)]))[0].r
  const read = async (fn: string, ...args: any[]): Promise<any> =>
    (await sql(`select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(',')}) r`, args.map(a => a && typeof a === 'object' ? JSON.stringify(a) : a)))[0].r
  const post = (p: J) => act('txn.post', p)
  const D = '2026-01-10'
  const bank = async (opening: string, x: J = {}) => (await act('account.create', { name: 'Bank', category: 'Bank', opening_balance: opening, date: '2026-01-01', ...x })).id as string
  const net = async () => Number((await read('get_overview')).net_worth)
  const bal = async (id: string) => Number((await read('list_accounts')).find((a: J) => a.id === id).balance)
  const inv = (id: string) => read('get_investment', id)
  const loan = (id: string) => read('get_loan', id)
  return { uid, sql, act, preview, read, post, bank, net, bal, inv, loan, D }
}
