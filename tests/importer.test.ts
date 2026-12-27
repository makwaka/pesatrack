import { describe, expect, it } from 'vitest'
import { closing, dateOrder, duplicates, findColumns, moved, parseCsv, payload, readAmount, readDate, readGrid, suggest, targets, templateRows, toLines, type Book, type Known } from '../src/lib/importer'
import { downloadName, inspect, sniff } from '../src/lib/files'
import { newDb, newUser, type J } from './harness'

const mpesa = `\ufeffMPESA FULL STATEMENT,,,,,,
Customer Name:,JANE DOE,,,,,
Receipt No.,Completion Time,Details,Transaction Status,Paid In,Withdrawn,Balance
SAF5,2026-02-10 18:20:11,Customer Transfer of Funds Charge,Completed,,-13.00,"5,137.00"
SAF5,2026-02-10 18:20:11,"Customer Transfer to 0712***345 - PETER, K",Completed,,"-1,000.00","5,150.00"
SAF4,2026-02-09 08:00:00,Airtime Purchase,Completed,,-100.00,"6,150.00"
SAF3,2026-02-08 08:00:00,Pay Bill to 888880 - KPLC PREPAID,Completed,,-750.00,"6,250.00"
SAFX,2026-02-07 09:00:00,Pay Merchant,Failed,,-70.00,"7,000.00"
SAF1,2026-02-01 07:30:00,Business Payment from 300600 - ACME LTD SALARY,Completed,"6,000.00",,"7,000.00"
,Disclaimer: this record is produced for your personal use,,,,,`
const read = (t: string) => { const g = parseCsv(t), f = findColumns(g); return { ...f, ...toLines(g, f.header, f.map, dateOrder(g.slice(f.header + 1).map(r => r[f.map.date!] ?? '')).order) } }

describe('reading statements', () => {
  it('reads an M-Pesa statement: finds the columns, turns it oldest first, joins charges, skips failures', () => {
    const { header, lines, ignored } = read(mpesa); expect(header).toBe(2); expect(ignored).toBe(1)
    expect(lines.filter(l => !l.skip).map(l => [l.reference, l.date, l.delta, l.fee])).toEqual([['SAF1', '2026-02-01', '6000', '0'], ['SAF3', '2026-02-08', '-750', '0'], ['SAF4', '2026-02-09', '-100', '0'], ['SAF5', '2026-02-10', '-1000', '13']])
    expect(lines.find(l => l.skip)).toMatchObject({ reference: 'SAFX', skip: 'Status is “Failed”' }); expect(closing(lines)).toEqual({ date: '2026-02-10', balance: '5137' }); expect(lines.some(l => l.gap)).toBe(false); expect(moved(lines.at(-1)!).toFixed()).toBe('-1013')
  })
  it('reads a bank export with other separators, a signed amount and a missing row', () => {
    const { lines } = read('Value Date;Narration;Ref;Amount;Balance\n13/01/2026;POS NAIVAS;A100;(1.250,50);8.749,50\n14/01/2026;SALARY;A101;20.000,00;28.749,50\n16/01/2026;ATM;A103;-500,00;27.249,50')
    expect(lines.map(l => [l.date, l.delta, !!l.gap])).toEqual([['2026-01-13', '-1250.5', false], ['2026-01-14', '20000', false], ['2026-01-16', '-500', true]])
  })
  it('says what is wrong with a row instead of dropping it', () => {
    const { lines } = read('Date,Description,Amount\n2026-01-05,Fine,10\n31/02/2026,No such day,10\n2026-01-06,Odd,12x\n2026-01-07,Nil,0'); expect(lines.map(l => l.error ?? l.skip ?? 'ok').sort()).toEqual(['An amount could not be read', 'No money moved', 'ok', '“31/02/2026” is not a date'])
  })
  it('reads dates and amounts written many ways', () => {
    expect(['2026-3-5', '05/03/2026 10:22', '5-Mar-26', '5 March 2026', 'Mar 5, 2026', '05.03.2026'].map(x => readDate(x, 'dmy'))).toEqual(Array(6).fill('2026-03-05')); expect(readDate('03/05/2026', 'mdy')).toBe('2026-03-05'); expect(readDate('29/02/2026', 'dmy')).toBeNull(); expect(readDate('2026-03-05x', 'dmy')).toBeNull()
    expect(dateOrder(['01/02/2026', '03/04/2026'])).toEqual({ order: 'dmy', sure: false }); expect(dateOrder(['01/25/2026'])).toEqual({ order: 'mdy', sure: true }); expect(dateOrder(['25/01/2026'])).toEqual({ order: 'dmy', sure: true })
    const a = (x: string) => { const v = readAmount(x); return v?.toFixed() ?? v }; expect(['1,234.50', 'KES 1,000', '(500)', '-500.00', '500.00 DR', '500 CR', 'Ksh.2,500', 'KES -40', '1,234', '12,34,567.00', '1.234,56', '12,5', '-', ''].map(a)).toEqual(['1234.5', '1000', '-500', '-500', '-500', '500', '2500', '-40', '1234', '1234567', '1234.56', '12.5', null, null]); expect(a('12x')).toBeUndefined(); expect(a('1.2.3')).toBeUndefined()
  })
  it('handles quotes, line breaks in cells and Excel files, and explains files it cannot read', async () => {
    expect(parseCsv('a,"b ""x"", c","d\ne"\r\n1,2,3')).toEqual([['a', 'b "x", c', 'd\ne'], ['1', '2', '3']])
    await expect(readGrid(new File(['%PDF-1.7 ...'], 'a.pdf'))).rejects.toThrow('PDF'); await expect(readGrid(new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2])], 'a.xls'))).rejects.toThrow('older'); await expect(readGrid(new File(['only'], 'a.csv'))).rejects.toThrow('no rows')
  })
})
const known = (id: string, date: string, delta: string, reference: string | null = null): Known => ({ id, date, delta, reference, title: id })
describe('duplicates', () => {
  it('matches by reference first, then by date and amount, and never uses one record twice', () => {
    const { lines } = read('Date,Description,Ref,Amount\n2026-01-05,A,QWE1,-100\n2026-01-06,B,,-100\n2026-01-06,C,,-100\n2026-01-08,D,,-55\n2026-01-09,E,ZZZ9,-70\n2026-01-09,E,ZZZ9,-70\n2026-01-10,F,NEW1,-9')
    const { dups, unseen } = duplicates(lines, [known('ref', '2026-01-05', '-111', 'qwe1'), known('one', '2026-01-06', '-100'), known('next', '2026-01-09', '-55'), known('other', '2026-01-07', '-42'), known('refd', '2026-01-10', '-9', 'OLD1'), known('late', '2026-03-01', '-9')])
    expect([...dups].map(([l, d]) => [l, d.why, d.known?.id ?? d.line])).toEqual([[2, 'reference', 'ref'], [3, 'same', 'one'], [5, 'same', 'next'], [7, 'file', 6]]); expect(unseen.map(k => k.id)).toEqual(['other', 'refd'])
  })
})
describe('from statement to ledger', () => {
  it('suggests, saves and lands on the statement’s own closing balance', async () => {
    const u = await newUser(await newDb()), acc = await u.bank('1000', { name: 'M-Pesa', category: 'M-Pesa' }), book = async (): Promise<Book> => ({ boot: await u.read('get_bootstrap'), accounts: await u.read('list_accounts'), investments: await u.read('list_investments'), loans: await u.read('list_loans'), debts: await u.read('list_debts'), past: (await u.read('list_transactions', { limit: 1000 })).rows })
    const b = await book(), lines = read(mpesa).lines.filter(l => !l.skip), name = (id: string) => b.boot.categories.find(c => c.id === id)?.name, ch = lines.map(l => suggest(l, acc, b)); expect(ch.map(c => name(c.target))).toEqual(['Salary', 'Electricity', 'Airtime', undefined])
    const gift = b.boot.categories.find(c => c.code === 'expense.family')!; ch[3] = { kind: 'expense', target: gift.id, from: 'you' }
    await u.act('import.save', { batch_id: crypto.randomUUID(), file_name: 'm.csv', source: 'statement', account_id: acc, rows: lines.map((l, i) => ({ line: l.line, raw: l.raw, txn: payload(l, ch[i], acc) })) })
    expect(await u.bal(acc)).toBe(5137)
    const again = await book(), rows = (await u.read('list_transactions', { account_id: acc, limit: 100 })).rows.filter((t: J) => t.type !== 'opening'); expect(duplicates(lines, rows.map((t: J) => known(t.id, t.date, t.delta, t.reference))).dups.size).toBe(4)
    expect(suggest(lines[3], acc, again)).toMatchObject({ target: gift.id, from: 'history' })
  })
  it('records transfers, investments, loans and debts from the template’s words', async () => {
    const u = await newUser(await newDb()), a = await u.bank('100000', { name: 'Main' }), c = await u.bank('0', { name: 'Wallet' }), day = '2026-01-05'
    const i = (await u.act('investment.create', { name: 'MMF', category: 'Money Market Fund', date: day })).id, l = (await u.act('loan.create', { person_name: 'Ali', amount: '500', source: 'account', account_id: a, date: day })).id, li = (await u.act('loan.create', { person_name: 'Zed', amount: '500', source: 'account', account_id: a, date: day, interest_type: 'fixed', interest_value: '50' })).id, d = (await u.act('debt.create', { lender: 'Sis', amount: '900', source: 'account', account_id: a, date: day })).id
    const b: Book = { boot: await u.read('get_bootstrap'), accounts: await u.read('list_accounts'), investments: await u.read('list_investments'), loans: await u.read('list_loans'), debts: await u.read('list_debts'), past: [] }
    const { lines } = read('Date,Type,Account,Category,To,Amount,Fee\n2026-01-06,Transfer,Main,,Wallet,3000,29\n2026-01-06,Investment,Main,,mmf,5000,\n2026-01-07,Income,Main,,,200,\n2026-01-07,Expense,Main,food and groceries,,50,'), ch = lines.map(x => suggest(x, a, b)); expect(ch.map(x => x.kind)).toEqual(['transfer', 'contribution', 'income', 'expense']); expect([ch[0].target, ch[1].target]).toEqual([c, i])
    expect(targets(lines[2], 'loan_repay', a, b).map(t => t.value)).toEqual([l]); expect(li).toBeTruthy(); ch[2] = { kind: 'loan_repay', target: l }
    const before = await u.bal(a); await u.act('import.save', { batch_id: crypto.randomUUID(), file_name: 't.csv', rows: lines.map((x, n) => ({ line: x.line, raw: x.raw, txn: payload(x, ch[n], a) })) }); expect(await u.bal(a)).toBe(before - 3029 - 5000 + 200 - 50); expect((await u.loan(l)).principal_due).toMatch(/^300/)
    await u.act('import.save', { batch_id: crypto.randomUUID(), file_name: 'd.csv', rows: [{ line: 1, raw: '', txn: payload({ ...lines[0], delta: '-400', fee: '5' }, { kind: 'debt_repay', target: d }, a) }] }); expect(await u.bal(a)).toBe(before - 3029 - 5000 + 200 - 50 - 405)
    const t = findColumns(templateRows('Main', day)); expect(Object.keys(t.map).length).toBe(10)
  })
})
describe('document files', () => {
  it('goes by the contents, not the name', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]); expect(sniff(png)).toBe('image/png'); await expect(inspect(new File(['<script>'], 'x.png', { type: 'image/png' }))).rejects.toThrow('PDF, JPG or PNG'); await expect(inspect(new File([], 'x.png'))).rejects.toThrow('empty')
    const i = await inspect(new File([png], 'x.html', { type: 'text/html' })); expect([i.mime, i.blob.type, i.sha256.length]).toEqual(['image/png', 'image/png', 64]); expect(downloadName({ name: 'a/b:c', mime: 'application/pdf' })).toBe('a b c.pdf'); expect(downloadName({ name: 'x.JPEG', mime: 'image/jpeg' })).toBe('x.JPEG')
  })
})
