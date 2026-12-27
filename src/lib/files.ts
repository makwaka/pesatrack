import type { Json } from './types'

export const MAX_FILE = 10 * 1024 * 1024
export const docKinds = ['Receipt', 'M-Pesa receipt', 'Bank statement', 'Investment statement', 'Dividend statement', 'Loan agreement', 'Repayment confirmation', 'Property document', 'Tax document', 'Other']
export interface DocLink { id: string; ledger_id: string | null; transaction_id: string | null; person_id: string | null; kind: string; name: string | null; type: string | null; date: string | null }
export interface Doc { id: string; name: string; kind: string; mime: 'application/pdf' | 'image/jpeg' | 'image/png'; size: number; sha256: string; doc_date: string | null; notes: string | null; created_at: string; links: DocLink[] }
export type Target = { ledger_id: string } | { transaction_id: string } | { person_id: string }
/** Where the bytes of a document live. Cloud: a private bucket. Elsewhere: this browser. */
export interface FileStore { put(id: string, b: Blob): Promise<void>; get(id: string): Promise<Blob>; remove(id: string): Promise<void> }

const starts = (b: Uint8Array, sig: number[]) => sig.every((x, i) => b[i] === x)
/** The file's real type, from its contents. A renamed file keeps its true type. */
export function sniff(b: Uint8Array): Doc['mime'] | null {
  if (starts(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'
  if (starts(b, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  return null
}
export const sizeText = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`
export async function inspect(f: Blob & { name?: string }) {
  if (!f.size) throw new Error('That file is empty'); if (f.size > MAX_FILE) throw new Error(`That file is ${sizeText(f.size)}. The most is 10 MB.`)
  const bytes = new Uint8Array(await f.arrayBuffer()), mime = sniff(bytes); if (!mime) throw new Error('Choose a PDF, JPG or PNG file')
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('')
  return { mime, sha256, size: f.size, blob: new Blob([bytes], { type: mime }) }
}
export const extOf = (m: Doc['mime']) => ({ 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' })[m]
export const downloadName = (d: Pick<Doc, 'name' | 'mime'>) => { const e = extOf(d.mime), n = d.name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'document'; return new RegExp(`\\.${e === 'jpg' ? 'jpe?g' : e}$`, 'i').test(n) ? n : `${n}.${e}` }
/** Uploads first and records second, so a record never points at a file that is not there. */
export async function addDocument(o: { files: FileStore; act(a: string, p: Json): Promise<Json>; existing: Doc[]; file: File; name: string; kind: string; doc_date?: string; target?: Target }) {
  const i = await inspect(o.file), same = o.existing.find(d => d.sha256 === i.sha256)
  if (same) { if (!o.target) throw new Error(`You already have this file, saved as “${same.name}”`); await o.act('document.link', { id: same.id, ...o.target }); return { id: same.id, linked: same.name } }
  const id = crypto.randomUUID(); await o.files.put(id, i.blob)
  try { await o.act('document.add', { id, name: o.name, kind: o.kind, doc_date: o.doc_date || undefined, mime: i.mime, size: i.size, sha256: i.sha256, ...o.target }) } catch (e) { await o.files.remove(id).catch(() => {}); throw e }
  return { id }
}
