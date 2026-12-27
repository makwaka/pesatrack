import Decimal from 'decimal.js'
Decimal.set({ precision: 40 })
/** Half-typed input such as "." counts as zero rather than throwing. */
export const D = (v: Decimal.Value | null | undefined) => { if (v === null || v === undefined || v === '') return new Decimal(0); try { return new Decimal(v) } catch { return new Decimal(0) } }
export const sum = (vs: Decimal.Value[]) => vs.reduce<Decimal>((a, b) => a.plus(b), new Decimal(0))
export const group = (s: string) => { const [i, f] = s.split('.'); const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ','); return f === undefined ? g : g + '.' + f }
/** KES 1,250,000.00, or KES 1.25M when compact. Uses a true minus sign. */
export function money(v: Decimal.Value, cur = 'KES', o: { compact?: boolean; sign?: boolean } = {}) {
  const d = D(v), a = d.abs()
  let body: string
  const unit = o.compact ? ([[1e9, 'B'], [1e6, 'M'], [1e4, 'K']] as const).find(([n]) => a.gte(n)) : undefined
  if (unit) body = a.div(unit[1] === 'K' ? 1000 : unit[0]).toDecimalPlaces(2).toString() + unit[1]
  else body = group(a.toFixed(2))
  const neg = d.isNegative() && !a.toDecimalPlaces(2).isZero()
  return `${neg ? '−' : o.sign && !a.toDecimalPlaces(2).isZero() ? '+' : ''}${cur} ${body}`
}
/** Percentage change, or null when there is nothing to compare with. */
export const pct = (part: Decimal.Value, whole: Decimal.Value) => D(whole).isZero() ? null : D(part).div(D(whole).abs()).times(100)
export const pctText = (p: Decimal | null, sign = false) => p === null ? '' : p.isZero() ? '0%' : `${p.isNegative() ? '−' : sign ? '+' : ''}${p.abs().toFixed(Math.abs(p.toNumber()) < 10 ? 2 : 1)}%`
export const tidyAmount = (s: string) => s.replace(/^\./, '0.').replace(/\.$/, '')
export const cleanAmount = (s: string) => s.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1')

/** Money-weighted annual return from dated flows (money in negative, money out positive). Null means insufficient data. */
export function xirr(flows: { date: string; amount: number }[]): number | null {
  const f = flows.filter(x => x.amount !== 0)
  if (!f.some(x => x.amount > 0) || !f.some(x => x.amount < 0)) return null
  const t0 = Math.min(...f.map(x => Date.parse(x.date))), t = f.map(x => (Date.parse(x.date) - t0) / 31536e6)
  if (Math.max(...t) < 30 / 365) return null
  const npv = (r: number) => f.reduce((s, x, i) => s + x.amount / (1 + r) ** t[i], 0)
  let lo = -0.9999, hi = 1
  while (npv(lo) * npv(hi) > 0) { hi *= 2; if (hi > 1e4) return null }
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (npv(lo) * npv(m) <= 0) hi = m; else lo = m }
  return (lo + hi) / 2
}
