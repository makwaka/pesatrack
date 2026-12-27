import Decimal from 'decimal.js'
import type { Account, Bootstrap, Debt, Investment, Json, Loan, Txn } from './types'
import { D } from './money'
import { daysBetween } from './labels'

// ---------- reading a file ----------
export function parseCsv(text: string): string[][] {
  const t = text.replace(/^\ufeff/, ''), head = t.split(/\r?\n/).slice(0, 25).join('\n'), count = (c: string) => head.split(c).length, sep = [',', ';', '\t', '|'].sort((a, b) => count(b) - count(a))[0], rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < t.length; i++) { const c = t[i]
    if (quoted) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = '' } else if (c === sep) { row.push(cell.trim()); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell.trim()); rows.push(row); row = []; cell = '' } else cell += c }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row) }
  return rows
}
const cellText = (v: unknown) => v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'number' ? new Decimal(v).toDecimalPlaces(6).toFixed() : String(v).trim()
export const MAX_ROWS = 5000
export async function readGrid(file: File): Promise<string[][]> {
  if (file.size > 10 * 1024 * 1024) throw new Error('That file is over 10 MB. Export a shorter period.')
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer()), zip = b[0] === 0x50 && b[1] === 0x4b
  if (b[0] === 0x25 && b[1] === 0x50) throw new Error('This is a PDF, which cannot be read reliably. Ask your bank or the M-Pesa app for the Excel or CSV version, or attach the PDF under Documents.')
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('This is an older or password-protected Excel file. Open it in Excel and save it as a normal .xlsx or CSV file first.')
  let g: string[][]
  if (zip) { const { default: read } = await import('read-excel-file/browser'); const sheets = await read(file).catch(() => { throw new Error('That Excel file could not be read. Save it again as .xlsx or CSV and try once more.') }) as { data: unknown[][] }[]; g = (sheets.sort((x, y) => y.data.length - x.data.length)[0]?.data ?? []).map(r => r.map(cellText)) }
  else { const buf = await file.arrayBuffer(); let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { text = new TextDecoder('windows-1252').decode(buf) } if (text.includes('\u0000')) throw new Error('Choose an Excel (.xlsx) or CSV file'); g = parseCsv(text) }
  while (g.length && !g.at(-1)!.some(Boolean)) g.pop(); if (g.filter(r => r.some(Boolean)).length < 2) throw new Error('There are no rows to read in that file')
  if (g.length > MAX_ROWS) throw new Error(`That file has ${g.length} rows. Import up to ${MAX_ROWS} at a time.`)
  return g
}

// ---------- understanding the columns ----------
export type Col = 'date' | 'description' | 'reference' | 'in' | 'out' | 'amount' | 'fee' | 'balance' | 'status' | 'type' | 'account' | 'category' | 'to' | 'notes'
export const cols: [Col, string, string?][] = [['date', 'Date'], ['description', 'Description'], ['reference', 'Reference'], ['in', 'Money in'], ['out', 'Money out'], ['amount', 'Amount', 'One column holding both, with a minus for money out'], ['fee', 'Fee'], ['balance', 'Balance'], ['status', 'Status'], ['type', 'Type'], ['account', 'Account'], ['category', 'Category'], ['to', 'To'], ['notes', 'Notes']]
const names: Record<Col, RegExp> = {
  date: /^(completion time|(transaction|trans|tran|txn|posting|posted|value|booking|entry)?[ .]*(date|date and time|date\/time|time)|date.*)$/, description: /^(details|description|narration|narrative|particulars|remarks|memo|(transaction|trans) (details|description|particulars|remarks)|payee)$/,
  reference: /^(receipt( no\.?| number)?|ref(erence)?( no\.?| number)?|(transaction|trans|txn) (id|ref|reference|no\.?|code)|cheque( no\.?| number)?|m-?pesa code)$/, in: /^(paid in|money in|credits?|credit amount|amount in|deposits?|received|cr)( ?\(.*\))?$/, out: /^(withdrawn|withdrawals?|paid out|money out|debits?|debit amount|amount out|payments?|spent|dr)( ?\(.*\))?$/,
  amount: /^((transaction |trans )?amount|value|total)( ?\(.*\))?$/, fee: /^(fees?|charges?|transaction (fee|cost|charge))( ?\(.*\))?$/, balance: /^((running |closing |available |ledger |book |account )?balance)( ?\(.*\))?$/, status: /^(transaction |trans )?status$/,
  type: /^((transaction |trans )?type|kind)$/, account: /^(account( name)?|from|from account|wallet)$/, category: /^(category|group)$/, to: /^(to|to account|transfer to|to account or investment|destination)$/, notes: /^(notes?|comments?)$/,
}
export type Mapping = Partial<Record<Col, number>>
export function findColumns(g: string[][]): { header: number; map: Mapping } {
  let best = { header: 0, map: {} as Mapping, score: -1 }
  g.slice(0, 60).forEach((r, header) => { const map: Mapping = {}; for (const [c] of cols) { const i = r.findIndex((x, n) => names[c].test(x.toLowerCase().replace(/\s+/g, ' ').trim()) && !Object.values(map).includes(n)); if (i >= 0) map[c] = i }
    const score = Object.keys(map).length + (map.date !== undefined ? 3 : 0) + (map.amount !== undefined || map.in !== undefined || map.out !== undefined ? 3 : 0); if (score > best.score) best = { header, map, score } })
  const m = best.map; if (m.in !== undefined && m.out !== undefined) delete m.amount
  return { header: best.header, map: m }
}
export type Order = 'dmy' | 'mdy'
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], two = (n: number) => String(n).padStart(2, '0')
const real = (y: number, m: number, d: number) => { if (y < 100) y += y < 70 ? 2000 : 1900; const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? `${y}-${two(m)}-${two(d)}` : null }
export function readDate(s: string, order: Order): string | null {
  const t = s.trim(); let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?=$|[T\s,])/.exec(t); if (m) return real(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?=$|[T\s,])/.exec(t); if (m) return order === 'dmy' ? real(+m[3], +m[2], +m[1]) : real(+m[3], +m[1], +m[2])
  m = /^(\d{1,2})(?:st|nd|rd|th)?[-\s/.]*([a-z]{3})[a-z]*\.?[-\s/.,]*(\d{4}|\d{2})(?=$|[T\s,])/i.exec(t); if (m) { const k = months.indexOf(m[2].toLowerCase()); return k < 0 ? null : real(+m[3], k + 1, +m[1]) }
  m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?=$|[T\s,])/i.exec(t); if (m) { const k = months.indexOf(m[1].toLowerCase()); return k < 0 ? null : real(+m[3], k + 1, +m[2]) }
  return null
}
/** Which number comes first in dates like 05/03/2026. `sure` is false when every date in the file could be read either way. */
export function dateOrder(xs: string[]): { order: Order; sure: boolean } {
  let d = false, m = false, plain = false; for (const x of xs) { const r = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(x.trim()); if (!r) continue; plain = true; if (+r[1] > 12) d = true; if (+r[2] > 12) m = true }
  return { order: m && !d ? 'mdy' : 'dmy', sure: !plain || d !== m }
}
/** Null when there is no number; undefined when there is something that is not an amount. */
export function readAmount(s: string): Decimal | null | undefined {
  let t = s.trim().replace(/\u00a0/g, ' '); if (!t || /^[-–—]$/.test(t)) return null
  const neg = /^\(.*\)$/.test(t) || /^[-−–]|[-−]$/.test(t.replace(/^[A-Za-z.]{1,4}\s*/, '')) || /\bdr\.?$/i.test(t); t = t.replace(/[()]/g, '').replace(/\b(cr|dr)\.?$/i, '').replace(/^[A-Za-z$€£.]{1,4}\s*(?=[-−–\d])/, '').replace(/[-−–+\s']/g, '').replace(/[$€£]/g, '')
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(t) || /^\d+,\d{1,2}$/.test(t)) t = t.replaceAll('.', '').replace(',', '.'); else if (/^\d+(,\d{2,3})*(\.\d+)?$/.test(t)) t = t.replaceAll(',', '')
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return undefined
  const v = new Decimal(t); return neg ? v.neg() : v
}

// ---------- turning rows into lines ----------
export interface Line { line: number; date: string; description: string; reference: string; delta: string; fee: string; balance: string | null; raw: string; error?: string; skip?: string; type: string; account: string; category: string; to: string; notes: string; gap?: boolean }
export const cleanRef = (s: string) => { const t = s.trim().toUpperCase(); return t.length >= 4 && !/^(N\/?A|NONE|NULL|0+)$/.test(t) ? t : '' }
const out = /^(expense|spending|spent|bill|withdrawal|payment|transfer|investment|contribution|debit|dr|out|money out|loan repayment|debt payment)/i, into = /^(income|deposit|credit|cr|in|money in|received|salary)/i
export function toLines(g: string[][], header: number, map: Mapping, order: Order): { lines: Line[]; ignored: number } {
  const at = (r: string[], c: Col) => map[c] === undefined ? '' : r[map[c]!] ?? ''; let lines: Line[] = [], ignored = 0
  g.slice(header + 1).forEach((r, i) => {
    const vals = { in: readAmount(at(r, 'in')), out: readAmount(at(r, 'out')), amount: readAmount(at(r, 'amount')), fee: readAmount(at(r, 'fee')), balance: readAmount(at(r, 'balance')) }, date = readDate(at(r, 'date'), order), type = at(r, 'type')
    let delta = new Decimal(0); if (vals.in) delta = delta.plus(vals.in.abs()); if (vals.out) delta = delta.minus(vals.out.abs())
    if (map.in === undefined && map.out === undefined && vals.amount) delta = out.test(type) ? vals.amount.abs().neg() : into.test(type) ? vals.amount.abs() : vals.amount
    const l: Line = { line: header + 2 + i, date: date ?? '', description: at(r, 'description').replace(/\s+/g, ' ').slice(0, 300), reference: at(r, 'reference').slice(0, 80), delta: delta.toFixed(), fee: (vals.fee?.abs() ?? new Decimal(0)).toFixed(), balance: vals.balance?.toFixed() ?? null, raw: r.join(' | ').slice(0, 1000), type, account: at(r, 'account'), category: at(r, 'category'), to: at(r, 'to'), notes: at(r, 'notes') }
    const nothing = delta.isZero(), wrong = Object.values(vals).includes(undefined)
    if (!date && nothing && !wrong || !date && !at(r, 'date') || !date && /total|balance|page|disclaimer/i.test(at(r, 'date'))) { ignored++; return } // headings, totals and page footers
    if (!date) l.error = `“${at(r, 'date')}” is not a date`; else if (wrong) l.error = 'An amount could not be read'
    else if (nothing) l.skip = 'No money moved'; else if (delta.decimalPlaces() > 4) l.error = 'The amount has too many decimal places'
    const st = at(r, 'status'); if (st && !/^(completed?|success(ful)?|posted|cleared|settled|ok|done)$/i.test(st)) l.skip = `Status is “${st}”`
    lines.push(l)
  })
  // Oldest first, whichever way the file runs. The running balance settles it when dates cannot.
  const ok = lines.filter(l => l.date), follows = (a: Line, b: Line) => !!a.balance && !!b.balance && D(a.balance).plus(b.delta).minus(b.fee).eq(b.balance), up = ok.filter((l, i) => i && follows(ok[i - 1], l)).length, down = ok.filter((l, i) => i && follows(l, ok[i - 1])).length
  if (down > up || down === up && ok.length > 1 && ok[0].date > ok.at(-1)!.date) lines.reverse()
  lines = lines.map((l, i) => [l, i] as const).sort(([a, i], [b, j]) => (a.date && b.date ? a.date.localeCompare(b.date) : 0) || i - j).map(x => x[0])
  if (Math.max(up, down) > 0) { let p: Line | null = null; for (const l of lines) { if (l.balance === null || l.skip || l.error) continue; if (p && !follows(p, l)) l.gap = true; p = l } }
  // M-Pesa and many banks put the charge on its own row under the same reference. It belongs with the payment.
  const main = new Map<string, Line>(); for (const l of lines) { const k = cleanRef(l.reference); if (k && !l.error && !l.skip && D(l.delta).isNegative() && !/\b(charge|fee)s?\b/i.test(l.description) && !main.has(k)) main.set(k, l) }
  lines = lines.filter(l => { const p = main.get(cleanRef(l.reference)); if (!p || p === l || l.error || l.skip || p.date !== l.date || !D(l.delta).isNegative() || !/\b(charge|fee)s?\b/i.test(l.description)) return true; p.fee = D(p.fee).plus(D(l.delta).abs()).toFixed(); if (l.balance) p.balance = l.balance; p.raw = (p.raw + ' + ' + l.raw).slice(0, 1000); return false })
  return { lines, ignored }
}
/** What the row does to the account, fee included. */
export const moved = (l: Pick<Line, 'delta' | 'fee'>) => D(l.delta).minus(l.fee)
export const closing = (lines: Line[]) => { const l = lines.filter(x => x.balance !== null && x.date).at(-1); return l ? { date: l.date, balance: l.balance! } : null }

// ---------- deciding what each line is ----------
export type Kind = 'income' | 'expense' | 'transfer' | 'contribution' | 'loan_repay' | 'debt_repay'
export const kindLabels: Record<Kind, string> = { income: 'Income', expense: 'Expense', transfer: 'Between my accounts', contribution: 'Into an investment', loan_repay: 'A borrower paid me back', debt_repay: 'I repaid a debt' }
export interface Choice { kind: Kind; target: string; from?: 'file' | 'history' | 'words' | 'you' }
export interface Book { boot: Bootstrap; accounts: Account[]; investments: Investment[]; loans: Loan[]; debts: Debt[]; past: Txn[] }
const words: [RegExp, string, 'in' | 'out'][] = [
  [/salary|payroll|wages/i, 'income.salary', 'in'], [/dividend/i, 'income.dividend', 'in'], [/interest/i, 'income.interest', 'in'], [/\brent\b/i, 'income.rent', 'in'],
  [/airtime|bundle/i, 'expense.airtime', 'out'], [/kplc|electric|token/i, 'expense.electricity', 'out'], [/water (co|bill|sewer)|nairobi water|nawasco/i, 'expense.water', 'out'], [/safaricom home|zuku|faiba|wi-?fi|internet|poa/i, 'expense.internet', 'out'],
  [/naivas|carrefour|quickmart|quick mart|chandarana|supermarket|grocer|eastmatt|cleanshelf/i, 'expense.food', 'out'], [/restaurant|cafe|java house|kfc|glovo|jumia food/i, 'expense.food', 'out'], [/\b(uber|bolt|matatu|fare|sgr|little cab)\b/i, 'expense.transport', 'out'], [/petrol|fuel|\b(shell|rubis|totalenergies|ola energy)\b/i, 'expense.fuel', 'out'],
  [/hospital|pharmacy|clinic|chemist|medical/i, 'expense.healthcare', 'out'], [/insurance|jubilee|britam|\bshif\b|\bnhif\b|\bsha\b/i, 'expense.insurance', 'out'], [/school|university|college|tuition/i, 'expense.education', 'out'], [/netflix|spotify|showmax|dstv|gotv|subscription/i, 'expense.subscriptions', 'out'],
  [/\brent\b|landlord/i, 'expense.rent', 'out'], [/church|tithe|offering|donation/i, 'expense.charity', 'out'], [/charge|\bfee\b|fuliza|ledger fee|excise|sms cost/i, 'expense.bank_charges', 'out'],
]
export const like = (s: string) => s.toLowerCase().replace(/[\d*#+/:.,-]+/g, ' ').replace(/\s+/g, ' ').trim()
const eq = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const accountFor = (l: Line, main: string, b: Book, named: Record<string, string> = {}) => !l.account ? main : named[l.account.toLowerCase()] ?? b.accounts.find(a => eq(a.name, l.account))?.id ?? main
/** A suggestion for every line. The person confirms each one before anything is saved. */
export function suggest(l: Line, account: string, b: Book): Choice {
  const inn = D(l.delta).gt(0), cats = b.boot.categories.filter(c => c.class === (inn ? 'income' : 'expense') && ['active', 'passive', 'spending'].includes(c.flow)), kind: Kind = inn ? 'income' : 'expense', cur = b.accounts.find(a => a.id === account)?.currency
  if (/^(transfer|between)/i.test(l.type) || l.to && b.accounts.some(a => eq(a.name, l.to))) return { kind: 'transfer', target: b.accounts.find(a => eq(a.name, l.to) && a.id !== account)?.id ?? '', from: 'file' }
  if (/^(investment|contribution)/i.test(l.type) || l.to && b.investments.some(a => eq(a.name, l.to))) return { kind: 'contribution', target: b.investments.find(a => eq(a.name, l.to) && !a.closed_on)?.id ?? '', from: 'file' }
  if (l.category) { const c = cats.find(c => eq(c.name, l.category)); if (c) return { kind, target: c.id, from: 'file' } }
  const key = like(l.description); if (key.length > 3) { const p = b.past.find(t => t.status === 'posted' && t.type === kind && like(t.description ?? '') === key && cats.some(c => c.id === t.payload.category_id)); if (p) return { kind, target: p.payload.category_id, from: 'history' } }
  const cash = b.accounts.find(a => a.category === 'Physical cash' && !a.archived && a.currency === cur && a.id !== account); if (cash && /agent (withdrawal|deposit)|(withdrawal|deposit) (of funds )?at agent|\batm\b|cash withdrawal|cash deposit/i.test(l.description)) return { kind: 'transfer', target: cash.id, from: 'words' }
  const w = words.find(([r, , way]) => way === (inn ? 'in' : 'out') && r.test(l.description)), c = w && cats.find(c => c.code === w[1]); return { kind, target: c?.id ?? '', from: c ? 'words' : undefined }
}
/** Only choices that can be recorded exactly from one line. A loan with interest needs its split entered by hand. */
export function targets(l: Pick<Line, 'delta'>, kind: Kind, account: string, b: Book): { value: string; label: string; note?: string }[] {
  const cur = b.accounts.find(a => a.id === account)?.currency
  if (kind === 'income' || kind === 'expense') { const all = b.boot.categories.filter(c => c.class === kind && ['active', 'passive', 'spending'].includes(c.flow)); return all.map(c => ({ value: c.id, label: c.name, note: all.find(p => p.id === c.parent_id)?.name })) }
  if (kind === 'transfer') return b.accounts.filter(a => !a.archived && a.id !== account && a.currency === cur).map(a => ({ value: a.id, label: a.name }))
  if (kind === 'contribution') return b.investments.filter(i => !i.archived && !i.closed_on && i.currency === cur).map(i => ({ value: i.id, label: i.name }))
  if (kind === 'loan_repay') return b.loans.filter(x => x.state === 'open' && x.interest_type === 'none' && x.currency === cur).map(x => ({ value: x.id, label: `${x.person}: ${x.purpose}` }))
  return b.debts.filter(d => d.state === 'open' && d.interest_type === 'none' && d.currency === cur).map(d => ({ value: d.id, label: d.lender }))
}
export const kindsFor = (l: Pick<Line, 'delta'>): Kind[] => D(l.delta).gt(0) ? ['income', 'transfer', 'loan_repay'] : ['expense', 'transfer', 'contribution', 'debt_repay']
export function payload(l: Line, c: Choice, account: string): Json {
  const inn = D(l.delta).gt(0), amount = D(l.delta).abs().toFixed(), x: Json = { type: c.kind, date: l.date, amount, fee: D(l.fee).isZero() ? undefined : l.fee, description: l.description || undefined, reference: l.reference || undefined, notes: l.notes || undefined }
  if (c.kind === 'transfer') return { ...x, from_id: inn ? c.target : account, to_id: inn ? account : c.target }
  if (c.kind === 'contribution') return { ...x, account_id: account, investment_id: c.target }
  if (c.kind === 'loan_repay') { const { amount: _a, ...y } = x; return { ...y, loan_id: c.target, account_id: account, principal: amount } }
  if (c.kind === 'debt_repay') { const { amount: _a, ...y } = x; return { ...y, liability_id: c.target, account_id: account, principal: amount } }
  return { ...x, account_id: account, category_id: c.target }
}

// ---------- duplicates and differences ----------
export interface Known { id: string; date: string; delta: string; reference: string | null; title: string }
export interface Dup { why: 'reference' | 'same' | 'file'; known?: Known; line?: number }
/** Each record you already have can explain only one line, so two genuine KES 100 payments on a day are not confused with one. */
export function duplicates(lines: Line[], known: Known[]): { dups: Map<number, Dup>; unseen: Known[] } {
  const left = new Set(known), dups = new Map<number, Dup>(), live = lines.filter(l => l.date && !l.error && !l.skip), take = (l: Line, why: Dup['why'], k?: Known) => { if (k) { left.delete(k); dups.set(l.line, { why, known: k }) } }
  for (const l of live) { const r = cleanRef(l.reference); if (r) take(l, 'reference', [...left].filter(k => cleanRef(k.reference ?? '') === r && D(k.delta).isNegative() === D(l.delta).isNegative()).sort((a, b) => Number(D(b.delta).eq(moved(l))) - Number(D(a.delta).eq(moved(l))))[0]) }
  for (const gap of [0, 1]) for (const l of live) if (!dups.has(l.line)) { const r = cleanRef(l.reference); take(l, 'same', [...left].find(k => Math.abs(daysBetween(k.date, l.date)) === gap && (D(k.delta).eq(moved(l)) || D(k.delta).eq(l.delta)) && !(r && cleanRef(k.reference ?? '')))) }
  const seen = new Map<string, number>(); for (const l of live) { const r = cleanRef(l.reference); if (!r) continue; const k = [r, l.date, l.delta].join('|'), o = seen.get(k); if (o && !dups.has(l.line)) dups.set(l.line, { why: 'file', line: o }); else if (!o) seen.set(k, l.line) }
  const ds = live.map(l => l.date).sort(); return { dups, unseen: ds.length ? [...left].filter(k => k.date >= ds[0] && k.date <= ds.at(-1)!) : [] }
}
export const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

// ---------- templates ----------
export const templateRows = (account: string, today: string): string[][] => [['Date', 'Type', 'Account', 'Category', 'To', 'Amount', 'Fee', 'Description', 'Reference', 'Notes'],
  [today, 'Income', account, 'Salary', '', '50000', '', 'Example: delete this row', 'EXAMPLE1', ''], [today, 'Expense', account, 'Food and groceries', '', '1200', '', 'Example: delete this row', 'EXAMPLE2', ''], [today, 'Transfer', account, '', 'Name of the other account', '3000', '29', 'Example: delete this row', 'EXAMPLE3', ''], [today, 'Investment', account, '', 'Name of the investment', '5000', '', 'Example: delete this row', 'EXAMPLE4', '']]
