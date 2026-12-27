import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronDown, X } from 'lucide-react'
import { NavLink } from 'react-router'
import type Decimal from 'decimal.js'
import { D, money, pct, pctText } from '../lib/money'
import { useApp } from '../lib/app'
import type { Loan } from '../lib/types'
import { countdown } from '../lib/labels'

const styles = { primary: 'bg-brand text-brand-ink hover:brightness-110', plain: 'border border-line bg-panel hover:bg-sunk', quiet: 'text-muted hover:bg-sunk hover:text-ink', danger: 'bg-neg text-white dark:text-navy hover:brightness-110' }
export function Button({ look = 'plain', className = '', small, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof styles; small?: boolean }) {
  return <button type="button" {...p} className={`inline-flex items-center justify-center gap-2 rounded-[10px] font-semibold whitespace-nowrap disabled:opacity-50 ${small ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4'} ${styles[look]} ${className}`} />
}
/** Every amount on screen goes through here, so the privacy eye hides all of them. */
export function Money({ v, cur, compact, sign, tone }: { v: Decimal.Value | null; cur?: string; compact?: boolean; sign?: boolean; tone?: boolean }) {
  const { hidden, boot } = useApp()
  if (v === null) return <>Insufficient data</>
  const c = cur ?? boot.profile.base_currency, d = D(v), full = money(v, c, { sign })
  const cls = tone && !d.isZero() && !hidden ? (d.isNegative() ? 'text-neg' : 'text-pos') : ''
  return <span className={`whitespace-nowrap ${cls}`} title={compact && !hidden ? full : undefined}>{hidden ? <span aria-label="Amount hidden">{c} ••••••</span> : compact ? money(v, c, { sign, compact }) : full}</span>
}
export function Delta({ now, was, label }: { now: string; was: string; label: string }) {
  const { hidden } = useApp(); const d = D(now).minus(was), p = pct(d, was), up = !d.isNegative(), Icon = up ? ArrowUp : ArrowDown
  return <span className="inline-flex flex-wrap items-center gap-x-1.5">
    {d.isZero() ? <span>No change</span> : <span className={`inline-flex items-center gap-1 font-semibold ${up ? 'text-[#4ade80]' : 'text-[#fca5a5]'}`}><Icon size={15} aria-label={up ? 'Up' : 'Down'} /><Money v={d.abs()} compact />{p && !hidden && <span>({pctText(p, true)})</span>}</span>}
    <span className="opacity-75">{label}</span></span>
}
export const Panel = ({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) =>
  <section className={`panel min-w-0 p-4 sm:p-5 ${className}`}>{(title || action) && <div className="mb-3 flex min-h-9 items-center justify-between gap-3"><h2 className="text-[17px] font-bold">{title}</h2>{action}</div>}{children}</section>
export const Stat = ({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) =>
  <div className="min-w-0"><dt className="text-sm text-muted">{label}</dt><dd className="text-[17px] font-bold break-words">{children}</dd>{note && <dd className="text-xs text-muted">{note}</dd>}</div>
export const Stats = ({ children }: { children: ReactNode }) => <dl className="grid grid-cols-2 gap-x-4 gap-y-4 md:grid-cols-3 xl:grid-cols-4">{children}</dl>
export const Empty = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) =>
  <div className="flex flex-col items-start gap-3 rounded-xl bg-sunk p-5"><div><p className="font-bold">{title}</p><p className="max-w-prose text-muted">{children}</p></div>{action}</div>
export const Loading = () => <div role="status" className="space-y-3"><span className="sr-only">Loading</span>{[90, 60, 75].map(w => <div key={w} className="h-5 rounded bg-sunk motion-safe:animate-pulse" style={{ width: w + '%' }} />)}</div>
export const Failed = ({ error, retry }: { error: Error; retry?: () => void }) => <div role="alert" className="rounded-xl bg-neg-soft p-4 text-neg"><p className="font-semibold">This could not be loaded</p><p>{error.message}</p>{retry && <Button small className="mt-3 text-ink" onClick={retry}>Try again</Button>}</div>
export const PageHead = ({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) =>
  <header className="mb-5 flex flex-wrap items-end justify-between gap-3"><div className="min-w-0"><h1 className="text-2xl font-extrabold break-words sm:text-[28px]">{title}</h1>{note && <p className="text-muted">{note}</p>}</div>{children && <div className="flex flex-wrap gap-2">{children}</div>}</header>

export const Tabs = ({ items }: { items: [string, string][] }) => <nav aria-label="Sections" className="mb-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line">{items.map(([to, l]) => <NavLink key={to} to={to} end className={({ isActive }) => `flex min-h-11 items-center border-b-2 px-3 font-semibold whitespace-nowrap ${isActive ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>{l}</NavLink>)}</nav>

const badge: Record<string, [string, string]> = {
  repaid: ['Fully repaid', 'bg-brand-soft text-pos'], active: ['Active', 'bg-info-soft text-info'], due_soon: ['Due soon', 'bg-warn-soft text-warn'], overdue: ['Overdue', 'bg-neg-soft text-neg'],
  partial: ['Partially repaid', 'bg-violet-soft text-violet'], no_date: ['No repayment date', 'bg-sunk text-muted'], written_off: ['Written off', 'bg-slate-700 text-white'], cancelled: ['Reversed', 'bg-sunk text-muted'],
}
export const Badge = ({ k }: { k: string }) => <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-bold whitespace-nowrap ${badge[k]?.[1] ?? 'bg-sunk text-muted'}`}>{badge[k]?.[0] ?? k}</span>
export const LoanBadges = ({ l, count = true }: { l: Loan; count?: boolean }) => <span className="inline-flex flex-wrap items-center gap-1.5">{l.badges.map(b => <Badge key={b} k={b} />)}{count && l.state === 'open' && l.days !== null && <span className="text-sm text-muted">{countdown(l)}</span>}</span>
const bar = { brand: 'bg-brand', warn: 'bg-[#d97706]', neg: 'bg-neg' }
export const Progress = ({ value, label, tone = 'brand' }: { value: number; label: string; tone?: keyof typeof bar }) => { const v = Math.max(0, Math.min(100, value)); return <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-sunk"><div className={`h-full rounded-full ${bar[tone]}`} style={{ width: v + '%' }} /></div> }

export function Dialog({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => { const el = ref.current!; if (!el.open) el.showModal(); document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = '' } }, [])
  return <dialog ref={ref} aria-labelledby={id} onCancel={e => { if (e.target === ref.current) { e.preventDefault(); onClose() } }}
    className={`max-h-[92dvh] w-full overflow-hidden rounded-t-2xl border border-line bg-panel shadow-2xl max-sm:mb-0 max-sm:max-w-none sm:rounded-2xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
    <div className="flex max-h-[92dvh] flex-col"><div className="flex items-center justify-between gap-3 border-b border-line py-3 pr-3 pl-5"><h2 id={id} className="text-lg font-bold">{title}</h2><button type="button" aria-label="Close" onClick={onClose} className="grid size-10 place-items-center rounded-lg text-muted hover:bg-sunk"><X size={20} /></button></div>{children}</div>
  </dialog>
}

export interface Opt { value: string; label: string; note?: string }
/** Searchable dropdown. With `create`, whatever is typed can be used as a new entry. */
export function Combo({ id, value, options, onChange, placeholder = 'Search or choose', create, invalid }: { id: string; value: string; options: Opt[]; onChange(v: string): void; placeholder?: string; create?: boolean; invalid?: boolean }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState<string | null>(null), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null)
  const sel = options.find(o => o.value === value), text = q ?? sel?.label ?? (create ? value : '')
  const s = (q ?? '').trim().toLowerCase(), hits: Opt[] = s ? options.filter(o => (o.label + ' ' + (o.note ?? '')).toLowerCase().includes(s)) : options
  const shown = create && s && !options.some(o => o.label.toLowerCase() === s) ? [...hits, { value: q!.trim(), label: q!.trim(), note: 'Add new' }] : hits
  const pick = (o?: Opt) => { if (o) onChange(o.value); setQ(null); setOpen(false) }
  useEffect(() => { list.current?.children[at]?.scrollIntoView({ block: 'nearest' }) }, [at])
  return <div className="relative" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) { if (create && s) onChange(options.find(o => o.label.toLowerCase() === s)?.value ?? q!.trim()); setQ(null); setOpen(false) } }}>
    <input id={id} role="combobox" aria-expanded={open} aria-controls={id + '-l'} aria-autocomplete="list" aria-activedescendant={open && shown[at] ? `${id}-${at}` : undefined} aria-invalid={invalid || undefined} autoComplete="off" className="input pr-9" placeholder={placeholder} value={text}
      onFocus={e => { setOpen(true); setAt(0); e.target.select() }} onClick={() => setOpen(true)} onChange={e => { setQ(e.target.value); setOpen(true); setAt(0) }}
      onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setAt(a => Math.min(a + 1, shown.length - 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(a => Math.max(a - 1, 0)) }
        else if (e.key === 'Enter' && open) { e.preventDefault(); pick(shown[at]) } else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setQ(null); setOpen(false) }
      }} />
    <ChevronDown size={17} className="pointer-events-none absolute top-3.5 right-3 text-muted" />
    {open && <ul ref={list} id={id + '-l'} role="listbox" className="mt-1 max-h-56 overflow-auto rounded-[10px] border border-line bg-panel p-1 shadow-lg">
      {shown.map((o, i) => <li key={o.value + i} id={`${id}-${i}`} role="option" aria-selected={o.value === value} onPointerDown={e => e.preventDefault()} onClick={() => pick(o)} onMouseEnter={() => setAt(i)}
        className={`flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-1.5 ${i === at ? 'bg-sunk' : ''}`}><span className="min-w-0 truncate">{o.label}</span><span className="flex shrink-0 items-center gap-2 text-sm text-muted">{o.note}{o.value === value && <Check size={16} className="text-brand" />}</span></li>)}
      {!shown.length && <li className="px-3 py-2 text-muted">{options.length ? 'Nothing matches' : 'Nothing to choose yet'}</li>}
    </ul>}
  </div>
}
