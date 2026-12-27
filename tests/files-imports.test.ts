import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser, type J } from './harness'

let db: PGlite; beforeAll(async () => { db = await newDb() })
const sha = () => randomUUID().replaceAll('-', '').repeat(2)
const file = (x: J = {}) => ({ id: randomUUID(), name: 'Receipt', kind: 'Receipt', mime: 'image/png', size: 1200, sha256: sha(), ...x })
const cat = async (u: Awaited<ReturnType<typeof newUser>>, code: string) => (await u.read('get_bootstrap')).categories.find((c: J) => c.code === code).id as string

describe('documents', () => {
  it('attaches to records, follows an edit, and is renamed and removed', async () => {
    const u = await newUser(db), bank = await u.bank('1000'), food = await cat(u, 'expense.food')
    const t = await u.post({ type: 'expense', account_id: bank, category_id: food, amount: '100', date: u.D })
    const d = file({ transaction_id: t.transaction_id }); await u.act('document.add', d); await u.act('document.link', { id: d.id, ledger_id: bank }); await u.act('document.link', { id: d.id, ledger_id: bank })
    const e = await u.act('txn.edit', { id: t.transaction_id, txn: { type: 'expense', account_id: bank, category_id: food, amount: '150', date: u.D } })
    let [x] = await u.read('list_documents'); expect(x.links.map((l: J) => l.transaction_id ?? l.ledger_id).sort()).toEqual([bank, e.transaction_id].sort())
    await u.act('document.update', { id: d.id, name: 'Lunch', kind: 'Other' }); await u.act('document.unlink', { link_id: x.links[0].id }); [x] = await u.read('list_documents'); expect([x.name, x.links.length]).toEqual(['Lunch', 1])
    await expect(u.act('document.add', file({ sha256: d.sha256 }))).rejects.toThrow('already have')
    await u.act('document.remove', { id: d.id }); expect(await u.read('list_documents')).toEqual([])
  })
  it('refuses other kinds of file, large files and other people’s records', async () => {
    const a = await newUser(db), b = await newUser(db), bank = await a.bank('10'), d = file(); await a.act('document.add', d); await b.bank('5')
    await expect(a.act('document.add', file({ mime: 'text/html' }))).rejects.toThrow(); await expect(a.act('document.add', file({ size: 10485761 }))).rejects.toThrow()
    await expect(b.act('document.add', file({ ledger_id: bank }))).rejects.toThrow('not found'); await expect(b.act('document.link', { id: d.id, ledger_id: bank })).rejects.toThrow('not found'); await expect(b.act('document.remove', { id: d.id })).rejects.toThrow('not found')
    expect(await b.read('list_documents')).toEqual([]); await expect(b.sql('delete from documents')).rejects.toThrow('permission denied')
  })
})
describe('imports', () => {
  const rows = (bank: string, food: string, pay: string, from = 1) => [{ line: from, raw: 'a', txn: { type: 'income', account_id: bank, category_id: pay, amount: '5000', date: '2026-01-05', reference: 'AAA1' } }, { line: from + 1, raw: 'b', txn: { type: 'expense', account_id: bank, category_id: food, amount: '300', fee: '11', date: '2026-01-06', reference: 'AAA2' } }]
  it('saves in parts, survives a retry, and undoes everything including edited rows', async () => {
    const u = await newUser(db), bank = await u.bank('1000'), food = await cat(u, 'expense.food'), pay = await cat(u, 'income.salary'), batch_id = randomUUID(), one = randomUUID(), p = { batch_id, file_name: 'jan.csv', source: 'mpesa', account_id: bank, statement_date: '2026-01-31', statement_balance: '5689' }
    await u.act('import.save', { ...p, rows: rows(bank, food, pay) }, one); const again = await u.act('import.save', { ...p, rows: rows(bank, food, pay) }, one); expect(again.duplicate).toBe(true)
    await u.act('import.save', { ...p, rows: rows(bank, food, pay, 3) }); expect(await u.bal(bank)).toBe(1000 + 2 * (5000 - 311))
    const t = (await u.read('list_transactions', { search: 'AAA2' })).rows[0]; await u.act('txn.edit', { id: t.id, txn: { ...t.payload, amount: '400' } })
    let [b] = await u.read('list_imports'); expect([b.rows, b.live, b.statement_balance, b.from]).toEqual([4, 4, '5689.0000', '2026-01-05'])
    expect((await u.act('import.undo', { id: batch_id })).left).toBe(0); expect(await u.bal(bank)).toBe(1000); [b] = await u.read('list_imports'); expect(b.live).toBe(0); expect(b.undone_at).toBeTruthy()
    await expect(u.act('import.save', { ...p, rows: rows(bank, food, pay, 9) })).rejects.toThrow('not found')
  })
  it('saves nothing when one row is wrong, and names the row', async () => {
    const u = await newUser(db), bank = await u.bank('1000'), food = await cat(u, 'expense.food'), pay = await cat(u, 'income.salary'), bad = rows(bank, food, pay); bad[1].txn.date = '2999-01-01'
    await expect(u.act('import.save', { batch_id: randomUUID(), file_name: 'x', rows: bad })).rejects.toThrow(/Row 2: .*future/); expect(await u.bal(bank)).toBe(1000); expect(await u.read('list_imports')).toEqual([])
    bad[1].txn = { ...bad[1].txn, type: 'opening' } as any; await expect(u.act('import.save', { batch_id: randomUUID(), file_name: 'x', rows: bad })).rejects.toThrow('Row 2: Choose what this is')
  })
  it('keeps one person’s import away from another', async () => {
    const a = await newUser(db), b = await newUser(db), bank = await a.bank('0'), food = await cat(a, 'expense.food'), pay = await cat(a, 'income.salary'), batch_id = randomUUID(); await a.act('import.save', { batch_id, file_name: 'x', rows: rows(bank, food, pay) })
    const own = await b.bank('0'), f2 = await cat(b, 'expense.food'), p2 = await cat(b, 'income.salary'); await expect(b.act('import.undo', { id: batch_id })).rejects.toThrow('not found'); await expect(b.act('import.save', { batch_id, file_name: 'x', rows: rows(own, f2, p2, 5) })).rejects.toThrow('not found'); expect(await b.read('list_imports')).toEqual([])
  })
  it('handles 100 rows well inside the time Supabase allows', async () => {
    const u = await newUser(db), bank = await u.bank('1000'), food = await cat(u, 'expense.food'), many = Array.from({ length: 1000 }, (_, i) => ({ line: i + 1, raw: '', txn: { type: 'expense', account_id: bank, category_id: food, amount: '1', date: `2026-01-${String(1 + i % 28).padStart(2, '0')}` } })), batch_id = randomUUID(); let slow = 0
    for (let i = 0; i < 1000; i += 100) { const t = Date.now(); await u.act('import.save', { batch_id, file_name: 'big', rows: many.slice(i, i + 100) }); slow = Math.max(slow, Date.now() - t) }
    const t = Date.now(); expect((await u.act('import.undo', { id: batch_id })).left).toBe(900); console.log('slowest 100 rows', slow, 'undo 100', Date.now() - t); expect(slow).toBeLessThan(6000)
  }, 60000)
})
describe('sign-in codes', () => {
  it('locks reads, saves and files until the code is entered', async () => {
    const d = await newDb(`
      create schema storage; grant usage on schema storage to authenticated; create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text); alter table storage.objects enable row level security; grant select, insert, delete on storage.objects to authenticated;
      create function storage.foldername(n text) returns text[] language sql immutable as $$ select (string_to_array(n,'/'))[1:array_length(string_to_array(n,'/'),1)-1] $$; grant execute on function storage.foldername to authenticated;
      create table auth.mfa_factors (user_id uuid, status text);`)
    const u = await newUser(d), other = await newUser(d), bank = await u.bank('50'), x = file(), put = (who: J, path: string, aal = 'aal1') => who.sql(`select set_config('request.jwt.claims','{"aal":"${aal}"}',true)`).then(() => who.sql('insert into storage.objects (bucket_id,name) values ($1,$2)', ['documents', path]))
    expect((await d.query<any>('select public from storage.buckets')).rows).toEqual([{ public: false }])
    await expect(u.act('document.add', x)).rejects.toThrow('did not finish uploading'); await expect(put(other, `${u.uid}/${x.id}`)).rejects.toThrow('row-level security'); await put(u, `${u.uid}/${x.id}`); await u.act('document.add', x)
    expect((await other.sql('select * from storage.objects')).length).toBe(0); expect((await u.sql('select * from storage.objects')).length).toBe(1)
    await d.query(`insert into auth.mfa_factors values ($1,'unverified')`, [u.uid]); expect(await u.bal(bank)).toBe(50)
    await d.query(`update auth.mfa_factors set status = 'verified'`)
    for (const f of [() => u.read('get_bootstrap'), () => u.read('list_accounts'), () => u.read('export_all'), () => u.bank('1'), () => u.sql('select * from transactions'), () => u.sql('select * from storage.objects'), () => put(u, `${u.uid}/${randomUUID()}`)]) await expect(f()).rejects.toThrow('sign-in code')
    const strong = await d.transaction(async t => { await t.query(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims','{"aal":"aal2"}',true)`, [u.uid]); await t.exec('set local role authenticated'); return (await t.query<any>('select list_accounts() r')).rows[0].r }); expect(strong.length).toBe(1)
    expect((await other.read('list_accounts'))).toEqual([]) // no codes turned on, so nothing changes
  })
  it('covers every table that holds someone’s records', async () => {
    const r = await db.query<any>(`select tablename from pg_tables where schemaname = 'public' and tablename <> 'sender_status' and (select count(*) from pg_policies p where p.tablename = pg_tables.tablename and p.schemaname = 'public' and policyname in ('own_rows','second_step')) <> 2`); expect(r.rows).toEqual([])
  })
})
describe('reminder sender', () => {
  const as = (role: string, q: string, a: any[] = []) => db.transaction(async t => { await t.exec('set local role ' + role); return (await t.query<any>(q, a)).rows[0]?.r })
  const dev = { endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(), p256dh: 'B'.repeat(87), auth: 'a'.repeat(22), label: 'Chrome' }
  it('takes each person once a day, reads only their records, and is closed to everyone else', async () => {
    const u = await newUser(db), o = await newUser(db); await u.bank('77', { name: 'Mine' }); await o.bank('88', { name: 'Theirs' })
    await expect(u.act('device.add', { ...dev, endpoint: 'https://evil.example/x' })).rejects.toThrow('not supported'); await expect(u.act('device.add', { ...dev, endpoint: 'https://evilfcm.googleapis.com.evil.example/x' })).rejects.toThrow('not supported')
    await u.act('reminders.save', { email: true, hour: 0 }); await u.act('device.add', dev)
    const mine = (l: any[]) => l.filter(x => x.user_id === u.uid), first = mine(await as('service_role', 'select reminder_due() r')); expect(first[0]).toMatchObject({ email: u.uid + '@test', test: false }); expect(first[0].devices.length).toBe(1)
    expect(mine(await as('service_role', 'select reminder_due() r'))).toEqual([])
    const f = await as('service_role', 'select reminder_feed($1) r', [u.uid]); expect(f.accounts.map((a: J) => a.name)).toEqual(['Mine'])
    await as('service_role', `select reminder_done($1, array['k1'], null, array[$2::uuid]) r`, [u.uid, first[0].devices[0].id]); const g = await u.read('get_reminders'); expect(g.devices).toEqual([]); expect(g.last_ok).toBeTruthy(); expect(g.sender).toBeNull()
    await as('service_role', `select reminder_status(true, 'PUB') r`); expect((await u.read('get_reminders')).sender).toMatchObject({ running: true, email: true, push_key: 'PUB' })
    for (const role of ['authenticated', 'anon']) for (const q of ['select reminder_due() r', `select reminder_feed('${u.uid}') r`, `select reminder_done('${u.uid}','{}',null,'{}') r`, `select reminder_status(true,'x') r`]) await expect(as(role, q)).rejects.toThrow('permission denied')
    await u.act('reminders.test', {}); expect(mine(await as('service_role', 'select reminder_due() r'))[0].test).toBe(true)
    expect(JSON.stringify((await u.sql(`select after from audit_log where action = 'device.add'`)))).not.toContain('fcm')
  })
})
