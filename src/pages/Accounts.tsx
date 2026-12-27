import { Link, useNavigate, useParams } from 'react-router'
import { useRead } from '../lib/app'
import type { Account } from '../lib/types'
import { D, sum } from '../lib/money'
import { day } from '../lib/labels'
import { Button, Empty, Failed, Loading, Money, PageHead, Panel, Stat, Stats } from '../components/ui'
import { useForms } from '../components/FormHost'
import { TxnList } from '../components/Transactions'
import { Attachments } from '../components/Documents'
import { RecordMenu } from '../components/RecordMenu'
import { Row } from '../components/Layout'

export function AccountsPage() {
  const q = useRead<Account[]>('list_accounts'), form = useForms(), go = useNavigate()
  if (q.error) return <Failed error={q.error} retry={() => q.refetch()} />; if (!q.data) return <Loading />
  const live = q.data.filter(a => !a.archived), old = q.data.filter(a => a.archived), groups = [...new Set(live.map(a => a.category))], total = (f: (a: Account) => boolean) => sum(q.data!.filter(f).map(a => a.base_balance))
  const list = (xs: Account[]) => <ul className="divide-y divide-line">{xs.map(a => <li key={a.id}><Row onClick={() => go('/accounts/' + a.id)}><span className="flex min-w-0 items-center gap-3"><span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl font-bold text-white" style={{ background: a.color }}>{a.name[0].toUpperCase()}</span><span className="min-w-0"><span className="block truncate font-semibold">{a.name}</span><span className="block truncate text-sm text-muted">{[a.institution, a.mask && `ending ${a.mask}`, !a.spendable && 'not for spending'].filter(Boolean).join(', ') || a.currency}</span></span></span><span className="text-right"><b className="block"><Money v={a.balance} cur={a.currency} tone={D(a.balance).isNegative()} /></b>{!D(a.balance).eq(a.base_balance) && <span className="text-sm text-muted"><Money v={a.base_balance} /></span>}</span></Row></li>)}</ul>
  return <><PageHead title="Accounts" note="Cash, bank and mobile money"><Button onClick={() => form('transfer')} disabled={live.length < 2}>Transfer</Button><Button look="primary" onClick={() => form('account')}>Add account</Button></PageHead>
    {!q.data.length ? <Empty title="Add your first account" action={<Button look="primary" onClick={() => form('account')}>Add account</Button>}>Start with M-Pesa, your bank or the cash you hold. You only need a name and today’s balance.</Empty> : <div className="space-y-5">
      <Panel><Stats><Stat label="Total cash"><Money v={total(() => true)} /></Stat><Stat label="Available to spend"><Money v={total(a => a.spendable)} /></Stat><Stat label="Mobile money"><Money v={total(a => /m-pesa|airtel|wallet/i.test(a.category))} /></Stat><Stat label="Bank"><Money v={total(a => /bank/i.test(a.category))} /></Stat></Stats></Panel>
      {groups.map(g => <Panel key={g} title={g}>{list(live.filter(a => a.category === g))}</Panel>)}{old.length > 0 && <Panel title="Archived">{list(old)}</Panel>}</div>}</>
}
export function AccountPage() {
  const { id = '' } = useParams(), q = useRead<Account[]>('list_accounts'), form = useForms()
  if (q.error) return <Failed error={q.error} />; if (!q.data) return <Loading />
  const a = q.data.find(x => x.id === id); if (!a) return <Empty title="Account not found" action={<Link className="font-semibold text-brand" to="/accounts">Back to accounts</Link>}>It may have been deleted.</Empty>
  const go = (k: string, x: object) => () => form(k, x as any)
  return <><Link to="/accounts" className="font-semibold text-brand">Accounts</Link><PageHead title={a.name} note={[a.category, a.institution, a.mask && `ending ${a.mask}`].filter(Boolean).join(', ')}><Button onClick={go('editAccount', { id })}>Edit</Button><RecordMenu id={id} name={a.name} archived={a.archived} back="/accounts" /></PageHead>
    <div className="space-y-5"><Panel><p className="text-muted">Balance</p><p className="mb-4 text-3xl font-extrabold"><Money v={a.balance} cur={a.currency} tone={D(a.balance).isNegative()} /></p>
      <div className="flex flex-wrap gap-2">{([['income', 'Receive income', { account_id: id }], ['expense', 'Record expense', { account_id: id }], ['transfer', 'Transfer out', { from_id: id }], ['addMoney', 'Invest', { account_id: id }], ['lend', 'Lend', { source_id: id }], ['repay', 'Loan returned', { account_id: id }], ['deposit', 'Deposit', { account_id: id }], ['withdrawal', 'Withdraw', { account_id: id }], ['reconcile', 'Correct balance', { subject_id: id }]] as const).map(([k, l, x]) => <Button key={k} small onClick={go(k, x)}>{l}</Button>)}</div></Panel>
      <Panel><Stats><Stat label="Opening balance"><Money v={a.opening_balance ?? '0'} cur={a.currency} /></Stat><Stat label="Last activity">{day(a.last_activity) || 'None yet'}</Stat><Stat label="Available for spending">{a.spendable ? 'Yes' : 'No'}</Stat>{a.currency && !D(a.balance).eq(a.base_balance) && <Stat label="In your main currency"><Money v={a.base_balance} /></Stat>}</Stats>{a.notes && <p className="mt-4 whitespace-pre-wrap">{a.notes}</p>}</Panel>
      <Panel title="History"><TxnList filter={{ account_id: id }} balances /></Panel><Attachments target={{ ledger_id: id! }} /></div></>
}
