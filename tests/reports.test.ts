import { beforeAll, expect, test } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import writeNode from 'write-excel-file/node'
import { newDb, newUser } from './harness'
import { seedDemo } from '../src/lib/demo'
import { buildReport, defs, totals, type Params, type Read, type Report } from '../src/lib/reports'
import { toCsv, toPdf, toSheet } from '../src/lib/export'
import type { Bootstrap } from '../src/lib/types'

// Every report is built from the demo records, whose totals are known.
const today = '2026-12-27', year: Params = { from: '2026-01-01', to: today }
let read: Read, boot: Bootstrap; const made = new Map<string, Report>()
const get = async (id: string, p: Partial<Params> = {}) => buildReport(defs.find(d => d.id === id)!, { ...year, ...p }, boot, read), n = (x: unknown) => Number(x), fact = (r: Report, l: string) => n(r.facts.find(f => f.label === l)!.v)
beforeAll(async () => {
  const db = await newDb(); await db.exec(`create or replace function app.today() returns date language sql stable as $$ select date '${today}' $$`)
  const u = await newUser(db); await seedDemo((a, p) => u.act(a, p), today, (await u.read('get_bootstrap')).categories)
  await u.act('profile.update', { display_name: 'Amina Wanjirũ' }).catch(() => {})
  read = async (fn, args = {}) => { const k = Object.keys(args), v = Object.values(args).map(x => x && typeof x === 'object' ? JSON.stringify(x) : x); return (await u.sql(`select public.${fn}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')}) r`, v))[0].r }
  boot = await read('get_bootstrap'); const inv = (await read<any[]>('list_investments'))[0].id, person = (await read<any[]>('list_loans')).find(l => l.person.startsWith('Peter')).person_id
  for (const d of defs) made.set(d.id, await get(d.id, { investment: d.needs === 'investment' ? inv : undefined, person: d.needs === 'person' ? person : undefined }))
}, 90000)
test('all 22 reports are there and every row fits its columns', () => { expect(made.size).toBe(22); for (const r of made.values()) for (const s of r.sections) for (const x of s.rows) { expect(x.cells.length, r.id).toBe(s.columns.length); x.cells.forEach((c, i) => { if (s.columns[i].kind === 'money' && c !== null) expect(c, r.id).toMatch(/^-?\d+\.\d\d$/) }) } })
test('position reports match the known totals', () => {
  for (const id of ['net-worth', 'balance-sheet']) expect(fact(made.get(id)!, 'Net worth')).toBe(3850000)
  const b = made.get('balance-sheet')!; expect([fact(b, 'Total assets'), fact(b, 'Total debts')]).toEqual([4350000, 500000]); expect(b.sections.slice(0, 4).reduce((a, s) => a + n(totals(s, 'KES')[0].cells[2]), 0)).toBe(4350000)
  expect(fact(made.get('portfolio')!, 'Total value')).toBe(2500000); expect(fact(made.get('outstanding')!, 'Owed to you')).toBe(150000)
})
test('statements add up from start to end', () => {
  for (const id of ['monthly', 'annual']) { const s = made.get(id)!.sections.find(x => x.title === 'How net worth changed')!.rows, v = s.map(r => n(r.cells[1])); expect(v.slice(0, -1).reduce((a, b) => a + b, 0)).toBeCloseTo(v.at(-1)!, 2); expect(v.at(-1)).toBe(3850000) }
  const c = made.get('cash-flow')!, end = c.sections.at(-1)!.rows.map(r => n(r.cells[1])); expect(end.slice(0, -1).reduce((a, b) => a + b, 0)).toBeCloseTo(end.at(-1)!, 2); expect(end.at(-1)).toBe(350000)
})
test('parts agree with wholes across reports', () => {
  const tot = (id: string) => fact(made.get(id)!, 'Total'); expect(tot('interest')).toBeGreaterThan(0); expect(tot('interest') + tot('dividends')).toBeLessThanOrEqual(tot('passive'))
  const ie = made.get('income-expense')!; expect(fact(ie, 'Income')).toBe(fact(made.get('annual')!, 'Income')); const m = totals(ie.sections[2], 'KES')[0].cells; expect([n(m[1]), n(m[2])]).toEqual([fact(ie, 'Income'), fact(ie, 'Expenses')])
  const st = made.get('investment')!; expect(n(st.sections[0].rows.at(-1)!.cells[6])).toBe(fact(st, 'Value at the end'))
})
test('filters narrow a report, and an empty period says so', async () => {
  const all = made.get('transactions')!.sections[0].rows.length, some = (await get('transactions', { type: 'expense' })).sections[0].rows; expect(some.length).toBeGreaterThan(0); expect(some.length).toBeLessThan(all); expect(some.every(r => r.cells[2] === 'Expense')).toBe(true)
  expect((await get('outstanding', { status: 'overdue' })).sections[0].rows.length).toBe(1); expect((await get('interest', { from: '2001-01-01', to: '2001-02-01' })).sections[0]).toMatchObject({ rows: [], empty: expect.any(String) })
  expect((await get('annual', { to: '2030-05-05' })).period).toContain('27 Dec 2026')
})
test('two currencies are never added together', () => { const s = { columns: [{ label: 'A', kind: 'text' as const }, { label: 'B', kind: 'money' as const, total: true }], rows: [{ cells: ['a', '10.00'] }, { cells: ['b', '5.00'], cur: 'USD' }, { cells: ['c', '1.00'] }] }; expect(totals(s, 'KES').map(r => r.cells)).toEqual([['Total KES', '11.00'], ['Total USD', '5.00']]) })
test('every report exports to CSV, Excel and PDF', async () => {
  const out = process.env.REPORT_DIR; if (out) mkdirSync(out, { recursive: true })
  for (const r of made.values()) {
    const csv = toCsv(r); expect(csv.startsWith('\ufeffPesaTrack\r\n')).toBe(true); expect(csv).not.toMatch(/undefined|NaN|\[object/)
    const s = toSheet(r), x = await (writeNode as any)(s.rows, { columns: s.columns, sheet: s.sheet }).toBuffer(); expect(x.subarray(0, 2).toString()).toBe('PK'); expect(s.sheet.length).toBeLessThanOrEqual(31)
    const pdf = Buffer.from(await (await toPdf(r)).arrayBuffer()); expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    if (out) { writeFileSync(`${out}/${r.id}.pdf`, pdf); writeFileSync(`${out}/${r.id}.xlsx`, x); writeFileSync(`${out}/${r.id}.csv`, csv) }
  }
}, 60000)
