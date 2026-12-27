import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAct, useApp, useRead } from '../lib/app'
import { D } from '../lib/money'
import { Button, Dialog, Loading, Money } from './ui'
interface Effect { net_before: string; net_after: string; changes: { id: string; name: string; currency: string; before: string; after: string }[] }
const Problem = ({ children }: { children: string }) => <p role="alert" className="rounded-xl bg-neg-soft p-3 text-neg">{children}</p>
/** Archive, restore and delete, shared by accounts, investments and loans. An archived cash account can be deleted along with its transactions. */
export function RecordMenu({ id, name, archived, back, cash }: { id: string; name: string; archived: boolean; back: string; cash?: boolean }) {
  const act = useAct(), { toast } = useApp(), go = useNavigate(), [ask, setAsk] = useState(false), [err, setErr] = useState(''), close = () => { setAsk(false); setErr('') }
  const run = async (a: string, m: string) => { try { await act(a, { id }); toast(m); if (a !== 'record.restore') go(back); setAsk(false) } catch (e) { setErr((e as Error).message) } }
  if (archived) return <><Button onClick={() => run('record.restore', 'Restored')}>Restore</Button><Button look="quiet" onClick={() => setAsk(true)}>Delete</Button>
    {ask && (cash ? <DeleteAccount id={id} name={name} back={back} close={close} /> : <Dialog title={`Delete ${name}?`} onClose={close}><div className="space-y-3 p-5"><p>This works only when it has no transactions left.</p>{err && <Problem>{err}</Problem>}<div className="flex gap-2 pt-1"><Button onClick={close}>Keep it</Button><Button look="danger" onClick={() => run('record.delete', 'Deleted')}>Delete</Button></div></div></Dialog>)}</>
  return <><Button look="quiet" onClick={() => setAsk(true)}>Archive or delete</Button>
    {ask && <Dialog title={`Archive or delete ${name}`} onClose={close}><div className="space-y-3 p-5"><p><b>Archive</b> hides it from lists and forms. Its value still counts in your net worth, and you can restore it.</p><p><b>Delete</b> works only when it has no transactions left.{cash && ' To delete it with its transactions, archive it first, then open it again and choose Delete.'}</p>{err && <Problem>{err}</Problem>}<div className="flex gap-2 pt-1"><Button look="primary" onClick={() => run('record.archive', 'Archived')}>Archive</Button><Button look="danger" onClick={() => run('record.delete', 'Deleted')}>Delete</Button></div></div></Dialog>}</>
}
/** Asks the database what would change before anything does. */
function DeleteAccount({ id, name, back, close }: { id: string; name: string; back: string; close(): void }) {
  const { backend, toast } = useApp(), act = useAct(), go = useNavigate(), [e, setE] = useState<Effect | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), n = useRead<{ total: number }>('list_transactions', { f: { account_id: id, limit: 1 } }).data?.total
  useEffect(() => { let on = true; backend.act('account.delete', { id }, true).then((r: any) => on && setE(r), (x: Error) => on && setErr(x.message)); return () => { on = false } }, [backend, id])
  const run = async () => { setBusy(true); try { await act('account.delete', { id }); toast(`${name} deleted`); go(back, { replace: true }) } catch (x) { setErr((x as Error).message); setBusy(false) } }
  return <Dialog title={`Delete ${name}?`} onClose={close}><div className="space-y-3 overflow-y-auto p-5">
    {err ? <Problem>{err}</Problem> : !e || n === undefined ? <Loading /> : <>
      <p>{n ? <>This removes the account and its <b>{n} transaction{n > 1 && 's'}</b> from your balances, spending and history. You cannot undo it.</> : 'This removes the account. You cannot undo it.'}</p>
      <dl className="space-y-1.5 rounded-xl bg-sunk p-3 text-sm">{e.changes.map(x => <div key={x.id} className="flex flex-wrap justify-between gap-x-3"><dt className="min-w-0 truncate">{x.name}</dt><dd><Money v={x.before} cur={x.currency} /> to <b><Money v={x.after} cur={x.currency} /></b></dd></div>)}<div className="flex flex-wrap justify-between gap-x-3"><dt>Net worth</dt><dd>{D(e.net_after).eq(e.net_before) ? 'No change' : <><Money v={e.net_before} /> to <b><Money v={e.net_after} /></b></>}</dd></div></dl>
      {e.changes.length > 0 && <p>The other balances change because money moved between them and this account. If those moves really happened, keep the account archived instead.</p>}
      <p className="text-sm text-muted">Bills and repeating items paid from it stay, and will ask you which account to use.</p></>}
    <div className="flex gap-2 pt-1"><Button onClick={close}>Keep it</Button>{e && !err && n !== undefined && <Button look="danger" disabled={busy} onClick={run}>{busy ? 'Deleting…' : 'Delete account'}</Button>}</div></div></Dialog>
}
