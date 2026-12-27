import { useState } from 'react'
import { useRead } from '../lib/app'
import { sizeText, type Doc } from '../lib/files'
import { AddDocument, DocDialog, DocRow, linkName } from '../components/Documents'
import { Button, Empty, Failed, Loading, PageHead, Panel } from '../components/ui'

export function DocumentsPage() {
  const q = useRead<Doc[]>('list_documents'), [add, setAdd] = useState(false), [open, setOpen] = useState<string | null>(null), [find, setFind] = useState(''), [kind, setKind] = useState(''), all = q.data ?? [], shown = all.find(d => d.id === open), s = find.trim().toLowerCase()
  const hits = all.filter(d => (!kind || d.kind === kind) && (!s || [d.name, d.kind, ...d.links.map(linkName)].join(' ').toLowerCase().includes(s)))
  return <><PageHead title="Documents" note={all.length ? `${all.length} file${all.length === 1 ? '' : 's'}, ${sizeText(all.reduce((n, d) => n + d.size, 0))}` : 'Receipts, statements and agreements, private to you'}><Button look="primary" onClick={() => setAdd(true)}>Add a document</Button></PageHead>
    {q.error ? <Failed error={q.error} retry={() => q.refetch()} /> : !q.data ? <Loading /> : !all.length ? <Empty title="No documents yet" action={<Button look="primary" onClick={() => setAdd(true)}>Add a document</Button>}>Keep receipts, statements, loan agreements and title documents next to the records they belong to. You can also attach one from any transaction, account, investment, loan, debt or asset.</Empty>
      : <Panel><div className="mb-3 grid gap-3 sm:grid-cols-[1fr_auto]"><input type="search" aria-label="Search documents" placeholder="Search by name or what it is attached to" className="input" value={find} onChange={e => setFind(e.target.value)} /><select aria-label="Kind of document" className="input sm:!w-56" value={kind} onChange={e => setKind(e.target.value)}><option value="">Every kind</option>{[...new Set(all.map(d => d.kind))].sort().map(k => <option key={k}>{k}</option>)}</select></div>
        {hits.length ? <ul className="divide-y divide-line">{hits.map(d => <li key={d.id}><DocRow d={d} open={() => setOpen(d.id)} note={d.links.length ? `. ${linkName(d.links[0])}${d.links.length > 1 ? ` and ${d.links.length - 1} more` : ''}` : '. Not attached to anything'} /></li>)}</ul> : <p className="text-muted">Nothing matches.</p>}</Panel>}
    {add && <AddDocument close={() => setAdd(false)} />}{shown && <DocDialog key={shown.id} d={shown} close={() => setOpen(null)} />}</>
}
