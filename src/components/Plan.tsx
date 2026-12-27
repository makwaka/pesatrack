import { useEffect, useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ArrowDownRight, ArrowUpRight, Info } from 'lucide-react'
import { Money } from './ui'
import { cleanAmount } from '../lib/money'
import { useApp } from '../lib/app'
import type { Bit, Line } from '../lib/insights'

export const Say = ({ text }: { text: Bit[] }) => <>{text.map((b, i) => typeof b === 'string' ? b : <b key={i}><Money v={b.v} cur={b.cur} compact={b.compact} /></b>)}</>
const mark = { good: [ArrowUpRight, 'text-pos', 'Good. '], bad: [ArrowDownRight, 'text-neg', 'Needs a look. '], note: [Info, 'text-muted', ''] } as const
export const Lines = ({ rows, none }: { rows: Line[]; none: string }) => rows.length ? <ul className="divide-y divide-line">{rows.map(r => { const [Icon, c, word] = mark[r.tone], body = <><Icon size={19} aria-hidden className={`mt-0.5 shrink-0 ${c}`} /><span className="min-w-0"><span className="sr-only">{word}</span><Say text={r.text} /></span></>
  return <li key={r.key}>{r.to ? <Link to={r.to} className="-mx-2 flex gap-2.5 rounded-lg px-2 py-2.5 hover:bg-sunk">{body}</Link> : <span className="flex gap-2.5 py-2.5">{body}</span>}</li> })}</ul> : <p className="text-muted">{none}</p>

/** A number you can type or drag. Typing accepts values past the end of the slider. */
export function Dial({ label, value, set, min = 0, max, step = 1, suffix, money, hint, limit = 1e15, low = 0 }: { label: string; value: number; set(v: number): void; min?: number; max: number; step?: number; suffix?: string; money?: boolean; hint?: ReactNode; limit?: number; low?: number }) {
  const id = useId(), { boot, hidden } = useApp(), [text, setText] = useState<string | null>(null), show = text ?? (money && hidden ? '••••••' : String(value))
  const type = (s: string) => { const neg = low < 0 && /^\s*[-−]/.test(s), c = cleanAmount(s), v = Number(c || 0) * (neg ? -1 : 1); setText((neg ? '-' : '') + c); if (Number.isFinite(v)) set(Math.max(low, Math.min(limit, v))) }
  return <div><div className="mb-1 flex items-center justify-between gap-3"><label htmlFor={id} className="text-sm font-semibold">{label}</label><span className="flex items-center gap-1.5 text-sm text-muted">{money && boot.profile.base_currency}<input id={id} inputMode="decimal" className="input !min-h-9 !w-28 !py-1 text-right !text-[15px] font-semibold" value={show} onFocus={() => setText(String(value))} onBlur={() => setText(null)} onChange={e => type(e.target.value)} />{suffix && <span className="w-8">{suffix}</span>}</span></div>
    <input type="range" aria-label={`${label}, slider`} aria-valuetext={money && hidden ? 'Hidden' : undefined} className="h-6 w-full accent-(--brand)" min={min} max={Math.max(max, value)} step={step} value={value} onChange={e => { setText(null); set(Number(e.target.value)) }} />{hint && <p className="text-xs text-muted">{hint}</p>}</div>
}
/** A plain box for a saved setting. Empty means "work it out from my records". */
export function Entry({ label, value, set, hint, suffix, money, placeholder }: { label: string; value: number | null; set(v: number | null): void; hint?: ReactNode; suffix?: string; money?: boolean; placeholder?: string }) {
  const id = useId(), { boot } = useApp(), [text, setText] = useState(value === null ? '' : String(value)); useEffect(() => { setText(t => (t === '' ? null : Number(t)) === value ? t : value === null ? '' : String(value)) }, [value])
  return <div><label htmlFor={id} className="mb-1 block text-sm font-semibold">{label}</label><div className="flex items-center gap-2">{money && <span className="text-sm text-muted">{boot.profile.base_currency}</span>}<input id={id} inputMode="decimal" className="input" placeholder={placeholder} value={text} onChange={e => { const c = cleanAmount(e.target.value); setText(c); set(c === '' || c === '.' ? null : Number(c)) }} />{suffix && <span className="text-sm whitespace-nowrap text-muted">{suffix}</span>}</div>{hint && <p className="mt-1 text-xs text-muted">{hint}</p>}</div>
}
export const Estimate = ({ children }: { children?: ReactNode }) => <p className="flex gap-2 rounded-xl bg-info-soft p-3 text-sm"><Info size={18} aria-hidden className="mt-0.5 shrink-0 text-info" /><span>{children ?? 'These are estimates, not promises. Real returns, inflation and spending will differ. Nothing here changes your records.'}</span></p>
export const Seg = <T extends string | number>({ items, value, set, label }: { items: readonly (readonly [T, string])[]; value: NoInfer<T>; set(v: NoInfer<T>): void; label: string }) => <div className="flex max-w-full gap-1 overflow-x-auto rounded-[10px] bg-sunk p-1" role="group" aria-label={label}>{items.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => set(k)} className={`min-h-9 rounded-md px-3 text-sm font-semibold whitespace-nowrap ${value === k ? 'bg-panel shadow-sm' : 'text-muted'}`}>{l}</button>)}</div>
