import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useAct, useApp } from '../lib/app'
import { Button, Dialog } from './ui'
/** Archive, restore and delete, shared by accounts, investments and loans. */
export function RecordMenu({ id, name, archived, back }: { id: string; name: string; archived: boolean; back: string }) {
  const act = useAct(), { toast } = useApp(), go = useNavigate(), [ask, setAsk] = useState(false), [err, setErr] = useState('')
  const run = async (a: string, m: string) => { try { await act(a, { id }); toast(m); if (a !== 'record.restore') go(back); setAsk(false) } catch (e) { setErr((e as Error).message) } }
  return <>{archived ? <Button onClick={() => run('record.restore', 'Restored')}>Restore</Button> : <Button look="quiet" onClick={() => setAsk(true)}>Archive or delete</Button>}
    {ask && <Dialog title={`Archive or delete ${name}`} onClose={() => { setAsk(false); setErr('') }}><div className="space-y-3 p-5"><p><b>Archive</b> hides it from lists and forms. Its value still counts in your net worth, and you can restore it.</p><p><b>Delete</b> works only when it has no transactions left.</p>{err && <p role="alert" className="rounded-xl bg-neg-soft p-3 text-neg">{err}</p>}<div className="flex gap-2 pt-1"><Button look="primary" onClick={() => run('record.archive', 'Archived')}>Archive</Button><Button look="danger" onClick={() => run('record.delete', 'Deleted')}>Delete</Button></div></div></Dialog>}</>
}
