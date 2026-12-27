import { useDeferredValue, useState } from 'react'
import { useRead } from '../lib/app'
import type { Account, Investment, Loan } from '../lib/types'
import { typeLabel } from '../lib/labels'
import { Button, Combo, Empty, PageHead, Panel } from '../components/ui'
import { TxnList } from '../components/Transactions'
const none = { search: '', type: '', account_id: '', from: '', to: '', status: 'posted' }
export function TransactionsPage() {
  const [f, setF] = useState(none), d = useDeferredValue(f), a = useRead<Account[]>('list_accounts'), i = useRead<Investment[]>('list_investments'), l = useRead<Loan[]>('list_loans'), set = (k: string) => (v: string) => setF(o => ({ ...o, [k]: v }))
  const opts = [...(a.data ?? []).map(x => ({ value: x.id, label: x.name, note: 'Account' })), ...(i.data ?? []).map(x => ({ value: x.id, label: x.name, note: 'Investment' })), ...(l.data ?? []).map(x => ({ value: x.id, label: `${x.person}: ${x.purpose}`, note: 'Loan' }))]
  const { type, ...rest } = d, dirty = JSON.stringify(f) !== JSON.stringify(none)
  return <><PageHead title="Transactions" note="Everything you have recorded, newest first" />
    <Panel className="mb-5"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="lg:col-span-2"><label htmlFor="fs" className="mb-1 block text-sm font-semibold">Search</label><input id="fs" type="search" className="input" placeholder="Name, note, reference or amount" value={f.search} onChange={e => set('search')(e.target.value)} /></div>
      <div><label htmlFor="ft" className="mb-1 block text-sm font-semibold">Type</label><select id="ft" className="input" value={f.type} onChange={e => set('type')(e.target.value)}><option value="">All types</option>{Object.entries(typeLabel).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <div><label htmlFor="fa" className="mb-1 block text-sm font-semibold">Account, investment or loan</label><Combo id="fa" value={f.account_id} options={opts} onChange={set('account_id')} placeholder="All" /></div>
      <div><label htmlFor="ff" className="mb-1 block text-sm font-semibold">From</label><input id="ff" type="date" className="input" value={f.from} onChange={e => set('from')(e.target.value)} /></div>
      <div><label htmlFor="fo" className="mb-1 block text-sm font-semibold">To</label><input id="fo" type="date" className="input" value={f.to} onChange={e => set('to')(e.target.value)} /></div>
      <div><label htmlFor="fu" className="mb-1 block text-sm font-semibold">Show</label><select id="fu" className="input" value={f.status} onChange={e => set('status')(e.target.value)}><option value="posted">Current</option><option value="void">Reversed and edited</option></select></div>
      {dirty && <div className="self-end"><Button look="quiet" onClick={() => setF(none)}>Clear filters</Button></div>}</div></Panel>
    <Panel><TxnList filter={{ ...rest, types: type ? [type] : [] }} balances={!!d.account_id} empty={<Empty title={dirty ? 'No matches' : 'No transactions yet'}>{dirty ? 'Try fewer filters.' : 'Use the + button to record your first one.'}</Empty>} /></Panel></>
}
