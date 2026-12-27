import { beforeAll, expect, test } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { newDb, newUser } from './harness'
import { seedDemo } from '../src/lib/demo'
// The demo is built around "today", so it is checked on awkward days: the 1st, a leap day, month ends.
let db: PGlite
beforeAll(async () => { db = await newDb() }, 60000)
test.each(['2026-12-27', '2027-01-01', '2028-02-29', '2027-03-31', '2027-07-02'])('demo opened on %s matches the sample dashboard exactly', async today => {
  await db.exec(`create or replace function app.today() returns date language sql stable as $$ select date '${today}' $$`)
  const u = await newUser(db), boot = await u.read('get_bootstrap'); await seedDemo((a, p) => u.act(a, p), today, boot.categories)
  const o = await u.read('get_overview'), n = (x: any) => Number(x), month = today.slice(0, 8) + '01', d = await u.read('get_dashboard', month, today)
  expect({ net: n(o.net_worth), assets: n(o.assets), debts: n(o.liabilities), cash: n(o.cash), inv: n(o.investments), lent: n(o.receivable) }).toEqual({ net: 3850000, assets: 4350000, debts: 500000, cash: 350000, inv: 2500000, lent: 150000 })
  expect([n(o.net_worth) - n(o.net_month_start), n(o.passive), n(d.months[0].passive)]).toEqual([185000, 28500, 28500])
  const inv = Object.fromEntries((await u.read('list_investments')).map((i: any) => [i.name, [n(i.contributed), n(i.value), n(i.earnings)]]))
  expect(inv).toEqual({ 'Money Market Fund': [700000, 765000, 65000], 'SACCO Deposits': [500000, 545000, 45000], 'SACCO Shares': [200000, 230000, 30000], 'Treasury Bonds': [450000, 495000, 45000], Stocks: [250000, 265000, 15000], Chama: [180000, 200000, 20000] })
  const owing = Object.fromEntries((await u.read('list_loans')).filter((l: any) => l.state === 'open').map((l: any) => [l.person.split(' ')[0], [n(l.total_due), l.badges]]))
  expect(owing).toEqual({ John: [50000, ['overdue']], Mary: [30000, ['due_soon']], David: [25000, ['active']], Peter: [15000, expect.arrayContaining(['partial'])], James: [30000, ['no_date']] })
  // no account is ever overdrawn along the way
  const low = await u.sql(`select min(b)::float m from (select sum(d) over (partition by ledger_account_id order by txn_date) b from (select ledger_account_id, txn_date, sum(amount) d from live_entries e where ledger_account_id in (select id from accounts) group by 1,2) x) y`)
  expect(low[0].m).toBeGreaterThanOrEqual(0)
}, 60000)
