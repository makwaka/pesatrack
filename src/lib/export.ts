import { format, parseISO } from 'date-fns'
import { totals, type Chart, type Column, type Report, type Row, type Section } from './reports'
import { D, group } from './money'
import { day } from './labels'

const own = (r: Row, main: string) => r.cur ?? main
const mixed = (s: Section) => s.rows.some(r => r.cur), hasMoney = (s: Section) => s.columns.some(c => c.kind === 'money')
export const fileName = (r: Report, ext: string) => `PesaTrack ${r.title} ${r.made}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() + '.' + ext

/** Quotes what needs it, and stops a spreadsheet from running a name or note that starts like a formula. */
export const csvCell = (v: string | null, text = true) => { let s = v ?? ''; if (text && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s }
export function toCsv(r: Report): string {
  const line = (xs: string[]) => xs.join(','), out = [line(['PesaTrack']), line([csvCell(r.title)]), line(['Prepared for', csvCell(r.name)]), line(['Period', csvCell(r.period)]), ...r.filters.map(f => line(['Filter', csvCell(f)])), ...r.notes.map(n => line(['Note', csvCell(n)]))]
  if (r.facts.length) out.push('', ...r.facts.map(f => line([csvCell(f.label), csvCell(f.v, false), f.kind === 'text' ? '' : f.cur ?? r.currency])))
  for (const s of r.sections) {
    const cur = hasMoney(s); out.push(''); if (s.title) out.push(csvCell(s.title)); out.push(line([...s.columns.map(c => csvCell(c.label)), ...(cur ? ['Currency'] : [])]))
    for (const x of [...s.rows, ...totals(s, r.currency)]) out.push(line([...x.cells.map((v, i) => csvCell(v, s.columns[i].kind === 'text' || i === 0 && s.columns[i].kind !== 'money')), ...(cur ? [own(x, r.currency)] : [])]))
    if (!s.rows.length) out.push(csvCell(s.empty ?? 'Nothing to show')); if (s.note) out.push(csvCell(s.note))
  }
  return '\ufeff' + out.join('\r\n') + '\r\n'
}

/** Rows for one worksheet. Money stays a real number and dates stay real dates, so both can be added up and sorted. */
export function toSheet(r: Report) {
  const rows: any[][] = [[{ value: 'PesaTrack', fontWeight: 'bold', textColor: '#1B6146' }], [{ value: r.title, fontWeight: 'bold', fontSize: 16 }], ['Prepared for', r.name], ['Period', r.period], ...r.filters.map(f => ['Filter', f])], head = (v: string, right: boolean) => ({ value: v, fontWeight: 'bold', backgroundColor: '#E8F0EB', align: right ? 'right' : 'left', wrap: true })
  const num = (v: string, strong?: boolean) => ({ value: D(v).toNumber(), type: Number, format: '#,##0.00;-#,##0.00', fontWeight: strong ? 'bold' : undefined })
  const cell = (c: Column, v: string | null, strong?: boolean) => v === null || v === '' ? null : c.kind === 'money' ? num(v, strong) : c.kind === 'date' && /^\d{4}-\d\d-\d\d$/.test(v) ? { value: new Date(v + 'T00:00:00Z'), type: Date, format: 'd mmm yyyy' } : c.kind === 'pct' && v.endsWith('%') ? { value: D(v.replace('−', '-').slice(0, -1)).div(100).toNumber(), type: Number, format: '0.00%' } : { value: v, type: String, fontWeight: strong ? 'bold' : undefined }
  if (r.facts.length) rows.push([], ...r.facts.map(f => [f.label, f.kind === 'text' ? f.v : num(f.v, true), f.cur ?? null]))
  for (const s of r.sections) {
    const cur = mixed(s); rows.push([]); if (s.title) rows.push([{ value: s.title, fontWeight: 'bold', fontSize: 13 }]); if (!s.rows.length) { rows.push([s.empty ?? 'Nothing to show']); continue }
    rows.push([...s.columns.map(c => head(c.label, c.kind === 'money' || c.kind === 'pct')), ...(cur ? [head('Currency', false)] : [])]); for (const x of [...s.rows, ...totals(s, r.currency)]) rows.push([...x.cells.map((v, i) => cell(s.columns[i], v, x.strong)), ...(cur ? [own(x, r.currency)] : [])]); if (s.note) rows.push([s.note])
  }
  rows.push([], ...r.notes.map(n => [n]))
  const wide = Math.max(...r.sections.map(s => s.columns.length + 1)), width = Array.from({ length: wide }, (_, i) => ({ width: Math.min(44, Math.max(14, ...r.sections.flatMap(s => s.rows.map(x => (x.cells[i] ?? '').length + 3)))) }))
  return { rows, columns: width, sheet: r.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) }
}
export async function toXlsx(r: Report): Promise<Blob> { const { default: write } = await import('write-excel-file/browser'), s = toSheet(r); return write(s.rows as any, { columns: s.columns, sheet: s.sheet } as any).toBlob() }

/** The PDF's built-in font covers Western European letters. Others lose their accents, or become "?" when there is nothing close. */
export const pdfText = (s: string) => [...s.replaceAll('−', '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replaceAll('…', '...').replaceAll('\u00a0', ' ')].map(c => c.charCodeAt(0) < 256 ? c : (c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/^[\x20-\xff]+$/)?.[0] ?? '?')).join('')
export const amountText = (v: string, cur: string | undefined) => { const d = D(v), neg = d.isNegative() && !d.toDecimalPlaces(2).isZero(); return `${neg ? '-' : ''}${cur ? cur + ' ' : ''}${group(d.abs().toFixed(2))}` }
export const cellText = (c: Column, v: string | null, cur?: string) => v === null ? '' : c.kind === 'money' ? amountText(v, cur) : c.kind === 'date' && /^\d{4}-/.test(v) ? day(v) : v
/** Adds up a chart's data by month, filling the gaps, for at most two years. */
export function byMonth(c: Extract<Chart, { kind: 'months' }>) { const m = new Map<string, number[]>(); for (const d of c.data) { const k = d.date.slice(0, 7), r = m.get(k) ?? c.series.map(() => 0); c.series.forEach((s, i) => { r[i] += Number(d[s.key] ?? 0) }); m.set(k, r) } const ks = [...m.keys()].sort(), out: { name: string; v: number[] }[] = []; if (ks.length) for (let [y, n] = ks[0].split('-').map(Number); ;) { const k = `${y}-${String(n).padStart(2, '0')}`; out.push({ name: format(parseISO(k + '-01'), 'MMM yy'), v: m.get(k) ?? c.series.map(() => 0) }); if (k >= ks.at(-1)!) break; if (++n > 12) { n = 1; y++ } } return out.slice(-24) }

const short = (n: number) => { const a = Math.abs(n), [d, u] = a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, '']; return (n < 0 ? '-' : '') + Number((a / (d as number)).toFixed(a / (d as number) < 10 ? 1 : 0)) + u }
const niceTop = (v: number) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(x => x * p).find(x => x >= v * 0.999)! }
export async function toPdf(r: Report): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const most = Math.max(...r.sections.map(s => s.columns.length)), doc = new jsPDF({ orientation: most > 7 ? 'landscape' : 'portrait', unit: 'mm', format: 'a4', compress: true }), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), L = 14, R = W - 14, t = pdfText, green: [number, number, number] = [4, 120, 87], ink: [number, number, number] = [16, 32, 51], soft: [number, number, number] = [91, 105, 122], colors: [number, number, number][] = [green, [59, 111, 209]]
  doc.setProperties({ title: t(r.title), subject: t(r.period), creator: 'PesaTrack' })
  let y = 16; const say = (s: string, size: number, c: [number, number, number], bold = false, x = L, align: 'left' | 'right' = 'left') => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...c); doc.text(t(s), x, y, { align }) }, room = (h: number) => { if (y + h > H - 16) { doc.addPage(); y = 18 } }
  say('PesaTrack', 11, green, true); say(`Prepared ${day(r.made)}`, 9, soft, false, R, 'right'); y += 9
  doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...ink); const title = doc.splitTextToSize(t(r.title), R - L) as string[]; doc.text(title, L, y); y += 7 * title.length
  if (r.name) { say(`For ${r.name}`, 10, soft); y += 5 } say(r.period, 10, soft); y += 5; for (const x of r.filters) { say(x, 10, soft); y += 5 }
  if (r.facts.length) { y += 3; const w = (R - L) / Math.max(3, r.facts.length); doc.setDrawColor(222, 228, 233); doc.line(L, y - 3, R, y - 3); r.facts.forEach((x, i) => { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...soft); doc.text(t(x.label), L + i * w, y + 2); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...ink); doc.text(t(x.kind === 'text' ? x.v : amountText(x.v, x.cur ?? r.currency)), L + i * w, y + 8, { maxWidth: w - 2 }) }); y += 15; doc.line(L, y - 3, R, y - 3) }
  if (r.chart) y = chart(r.chart)
  for (const s of r.sections) {
    y += 5; room(24); if (s.title) { say(s.title, 11.5, ink, true); y += 3 }
    if (!s.rows.length) { y += 3; say(s.empty ?? 'Nothing to show', 10, soft); y += 3; continue }
    const foot = totals(s, r.currency), look = (x: Row) => x.cells.map((v, i) => { const c = s.columns[i]; return { content: t(cellText(c, v, c.kind === 'money' ? x.cur : undefined)), styles: { halign: c.kind === 'money' || c.kind === 'pct' ? 'right' as const : 'left' as const, fontStyle: x.strong ? 'bold' as const : 'normal' as const } } })
    autoTable(doc, { startY: y, margin: { left: L, right: 14, top: 18, bottom: 16 }, theme: 'plain', rowPageBreak: 'avoid', showFoot: 'lastPage', styles: { font: 'helvetica', fontSize: most > 9 ? 7 : most > 5 ? 7.5 : 9, textColor: ink, cellPadding: { top: 1.5, bottom: 1.5, left: 1.2, right: 1.2 }, lineColor: [226, 231, 236], lineWidth: { bottom: 0.15 } }, headStyles: { fontStyle: 'bold', fillColor: [232, 243, 238] }, footStyles: { fontStyle: 'bold', lineWidth: { top: 0.4 }, lineColor: green },
      head: [s.columns.map(c => ({ content: t(c.label), styles: { halign: c.kind === 'money' || c.kind === 'pct' ? 'right' as const : 'left' as const } }))], body: s.rows.map(look), foot: foot.map(look), columnStyles: Object.fromEntries(s.columns.map((c, i) => [i, c.kind === 'date' ? { cellWidth: most > 7 ? 19 : 24 } : c.kind === 'money' ? { minCellWidth: 19 } : {}])) })
    y = (doc as any).lastAutoTable.finalY + 4; if (s.note) { room(6); say(s.note, 9, soft); y += 3 }
  }
  y += 5; doc.setFontSize(8.5); for (const n of r.notes) { const ls = doc.setFont('helvetica', 'normal').setFontSize(8.5).splitTextToSize(t(n), R - L) as string[]; room(4 * ls.length); doc.setTextColor(...soft); doc.text(ls, L, y); y += 4 * ls.length + 1 }
  const n = doc.getNumberOfPages(); for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...soft); doc.text(t(r.title), L, H - 8); doc.text(`Page ${i} of ${n}`, R, H - 8, { align: 'right' }) }
  return doc.output('blob')

  function chart(c: Chart) {
    const h = 48; y += 4; room(h + 16); say(c.title, 10.5, ink, true); y += 4; const top = y
    if (c.kind === 'bars') { const most = Math.max(...c.rows.map(x => x.v)), all = c.rows.reduce((a, x) => a + x.v, 0), x0 = L + 52, w = R - x0 - 46; c.rows.forEach(x => { room(6); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...ink); doc.text(t(x.name.length > 32 ? x.name.slice(0, 31) + '...' : x.name), L, y + 3); doc.setFillColor(...green); doc.rect(x0, y, Math.max(0.5, x.v / most * w), 3.6, 'F'); doc.text(`${amountText(String(x.v), undefined)}  ${(x.v / all * 100).toFixed(1)}%`, R, y + 3, { align: 'right' }); y += 6 }); return y }
    const ms = c.kind === 'months' ? byMonth(c) : [], vals = c.kind === 'months' ? ms.flatMap(m => m.v) : c.data.map(d => Number(d.v)), hi = niceTop(Math.max(0, ...vals)), low = Math.min(0, ...vals), lo = low < 0 ? -niceTop(-low) : 0, x0 = L + 13, w = R - x0, Y = (v: number) => top + 6 + (hi - v) / (hi - lo) * (h - 8)
    if (c.kind === 'months' && c.series.length > 1) { let x = L; c.series.forEach((s, i) => { doc.setFillColor(...colors[i]); doc.rect(x, top - 0.5, 3, 3, 'F'); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...soft); doc.text(t(s.label), x + 4.5, top + 2.1); x += doc.getTextWidth(t(s.label)) + 11 }) }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...soft); doc.setLineWidth(0.15); for (const v of [...new Set([lo, 0, hi / 2, hi])]) { doc.setDrawColor(222, 228, 233); doc.line(x0, Y(v), R, Y(v)); doc.text(short(v), x0 - 1.5, Y(v) + 1, { align: 'right' }) }
    if (c.kind === 'months') { const slot = w / ms.length, k = c.series.length, bw = Math.min(9, (slot - 1.6) / k), every = Math.ceil(ms.length / 12); ms.forEach((m, i) => { const mid = x0 + slot * (i + 0.5); m.v.forEach((v, j) => { if (!v) return; doc.setFillColor(...colors[j]); doc.rect(mid - bw * k / 2 + bw * j + 0.2, Math.min(Y(v), Y(0)), bw - 0.4, Math.max(0.2, Math.abs(Y(v) - Y(0))), 'F') }); if (i % every === 0) doc.text(m.name, mid, top + h + 3, { align: 'center' }) }) }
    else { const t0 = Date.parse(c.data[0].date), span = Math.max(1, Date.parse(c.data.at(-1)!.date) - t0), X = (d: string) => x0 + (Date.parse(d) - t0) / span * w; doc.setDrawColor(...green); doc.setLineWidth(0.6); c.data.forEach((d, i) => { if (i) doc.line(X(c.data[i - 1].date), Y(Number(c.data[i - 1].v)), X(d.date), Y(Number(d.v))) }); doc.text(day(c.data[0].date), x0, top + h + 3); doc.text(day(c.data.at(-1)!.date), R, top + h + 3, { align: 'right' }) }
    y = top + h + 6; return y
  }
}
export function save(b: Blob, name: string) { const u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000) }
export const toCsvRows = (rows: string[][]) => '\ufeff' + rows.map(r => r.map(v => csvCell(v)).join(',')).join('\r\n') + '\r\n'
