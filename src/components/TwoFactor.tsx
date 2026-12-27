import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { plainError, supabase } from '../lib/backend'
import { useApp } from '../lib/app'
import { day } from '../lib/labels'
import { Button, Loading, Panel } from './ui'

interface Factor { id: string; friendly_name?: string; status: string; factor_type: string; created_at: string }
const say = (e: unknown) => { const m = (e as Error).message; return /invalid.*code|code.*invalid|verif/i.test(m) ? 'That code is not right. Codes change every 30 seconds, so use the newest one.' : plainError(m) }
const must = <T,>(r: { data: T; error: Error | null }) => { if (r.error) throw r.error; return r.data as NonNullable<T> }
/** The database refuses too, so a wrong answer here only decides which screen comes first. */
export const needsCode = async (sb: SupabaseClient) => { try { const { data } = await sb.auth.mfa.getAuthenticatorAssuranceLevel(); return data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2' } catch { return false } }
const listed = async () => (must(await supabase!.auth.mfa.listFactors()).all as Factor[]).filter(f => f.factor_type === 'totp')
const Code = ({ id, value, set, focus }: { id: string; value: string; set(v: string): void; focus?: boolean }) => <input id={id} inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus={focus} className="input max-w-44 text-xl font-bold tracking-[0.25em]" value={value} onChange={e => set(e.target.value.replace(/\D/g, '').slice(0, 6))} />

export function CodeStep({ done, signOut }: { done(): void; signOut(): void }) {
  const [fs, setFs] = useState<Factor[] | null>(null), [pick, setPick] = useState(''), [code, setCode] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(() => { setErr(''); listed().then(x => { const ok = x.filter(f => f.status === 'verified'); setFs(ok); setPick(ok[0]?.id ?? '') }, e => setErr(say(e))) }, []); useEffect(load, [load])
  const submit = async (e: FormEvent) => { e.preventDefault(); if (code.length < 6) { setErr('Enter all six digits'); return } setBusy(true); setErr(''); try { must(await supabase!.auth.mfa.challengeAndVerify({ factorId: pick, code })); done() } catch (x) { setErr(say(x)); setCode('') } setBusy(false) }
  return <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 py-10"><img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="mb-5 size-12 rounded-xl" /><h1 className="text-2xl font-extrabold">Enter your code</h1><p className="mt-1 mb-5 text-muted">Open your authenticator app and type the six digits for PesaTrack.</p>
    {!fs ? !err && <Loading /> : <form noValidate onSubmit={submit} className="space-y-4">{fs.length > 1 && <div><label htmlFor="fd" className="mb-1 block font-semibold">Device</label><select id="fd" className="input" value={pick} onChange={e => setPick(e.target.value)}>{fs.map(f => <option key={f.id} value={f.id}>{f.friendly_name || 'Authenticator'}</option>)}</select></div>}<div><label htmlFor="mc" className="mb-1 block font-semibold">Six-digit code</label><Code id="mc" value={code} set={setCode} focus /></div><Button type="submit" look="primary" className="w-full" disabled={busy || !pick}>{busy ? 'Checking…' : 'Continue'}</Button></form>}
    {err && <p role="alert" className="mt-4 rounded-xl bg-neg-soft p-3 font-medium text-neg">{err}</p>}<div className="mt-5 flex flex-wrap gap-2">{!fs && err && <Button onClick={load}>Try again</Button>}<Button look="quiet" onClick={signOut}>Sign out</Button></div>
    <details className="mt-4 text-sm text-muted"><summary className="min-h-10 py-2 font-semibold">Lost your authenticator?</summary>Use a second device if you added one. Otherwise, whoever manages the Supabase project can remove the code from your account under Authentication, Users. Your records are not affected.</details></main>
}

/** Turning codes on, adding a spare device, and turning them off. */
export function TwoFactor() {
  const { toast } = useApp(), [fs, setFs] = useState<Factor[] | null>(null), [fresh, setFresh] = useState<{ id: string; qr: string; secret: string } | null>(null), [name, setName] = useState(''), [naming, setNaming] = useState(false), [code, setCode] = useState(''), [ask, setAsk] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const load = useCallback(async () => { try { setFs(await listed()) } catch (e) { setErr(say(e)) } }, []); useEffect(() => { void load() }, [load])
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(''); try { await f() } catch (e) { setErr(say(e)) } setBusy(false) }
  const start = () => run(async () => { const n = name.trim() || 'My phone', all = await listed(); if (all.some(f => f.status === 'verified' && f.friendly_name === n)) throw new Error('You already have a device with that name'); for (const f of all.filter(f => f.status !== 'verified')) must(await supabase!.auth.mfa.unenroll({ factorId: f.id })) // unfinished tries
    const d = must(await supabase!.auth.mfa.enroll({ factorType: 'totp', friendlyName: n, issuer: 'PesaTrack' })); setFresh({ id: d.id, qr: d.totp.qr_code, secret: d.totp.secret }); setCode(''); setNaming(false) })
  const finish = () => run(async () => { must(await supabase!.auth.mfa.challengeAndVerify({ factorId: fresh!.id, code })); setFresh(null); toast('Sign-in codes are on'); await load() })
  const stop = () => run(async () => { must(await supabase!.auth.mfa.unenroll({ factorId: ask })); await supabase!.auth.refreshSession(); setAsk(''); toast('Device removed'); await load() })
  const cancel = () => run(async () => { const id = fresh!.id; setFresh(null); await supabase!.auth.mfa.unenroll({ factorId: id }) }), on = fs?.filter(f => f.status === 'verified') ?? []
  return <Panel title="Two-factor sign-in"><p className="mb-3 text-muted">{on.length ? 'Signing in needs your password and a code from your authenticator app.' : 'Ask for a code from an app on your phone as well as your password. A stolen password is then not enough to see your records.'}</p>
    {!fs && !err && <Loading />}{on.length > 0 && <ul className="mb-3 divide-y divide-line">{on.map(f => <li key={f.id} className="py-2"><div className="flex items-center justify-between gap-3"><span><b>{f.friendly_name || 'Authenticator'}</b><span className="block text-sm text-muted">Added {day(f.created_at)}</span></span>{ask !== f.id && <Button small look="quiet" onClick={() => setAsk(f.id)}>Remove</Button>}</div>
      {ask === f.id && <div className="mt-2 rounded-xl border border-neg p-4"><p className="mb-3 font-semibold">{on.length === 1 ? 'Turn off sign-in codes? A password alone will open your records.' : 'Remove this device?'}</p><div className="flex gap-2"><Button onClick={() => setAsk('')}>Keep it</Button><Button look="danger" disabled={busy} onClick={stop}>{on.length === 1 ? 'Turn off' : 'Remove'}</Button></div></div>}</li>)}</ul>}
    {on.length === 1 && !fresh && !naming && <p className="mb-3 rounded-xl bg-warn-soft p-3 text-sm font-semibold text-warn">Add a second device too. If you lose the only one, you cannot sign in until the code is removed in Supabase.</p>}
    {fresh ? <div className="space-y-4"><ol className="list-decimal space-y-1 pl-5"><li>Open an authenticator app, such as Google Authenticator or Aegis.</li><li>Scan this picture, or type the key.</li><li>Enter the code it shows.</li></ol><img src={fresh.qr} alt="QR code for your authenticator app" className="size-48 rounded-xl bg-white p-2" /><p className="text-sm break-all">Key: <code className="font-semibold">{fresh.secret}</code></p><div><label htmlFor="nc" className="mb-1 block font-semibold">Six-digit code</label><Code id="nc" value={code} set={setCode} /></div><div className="flex gap-2"><Button onClick={cancel}>Cancel</Button><Button look="primary" disabled={busy || code.length < 6} onClick={finish}>{busy ? 'Checking…' : 'Turn on'}</Button></div></div>
      : naming ? <div><label htmlFor="fn" className="mb-1 block font-semibold">Name this device</label><input id="fn" className="input" maxLength={40} placeholder="My phone" value={name} onChange={e => setName(e.target.value)} /><div className="mt-3 flex gap-2"><Button onClick={() => setNaming(false)}>Cancel</Button><Button look="primary" disabled={busy} onClick={start}>Continue</Button></div></div>
      : fs && <Button onClick={() => { setName(on.length ? 'Second device' : ''); setNaming(true) }}>{on.length ? 'Add another device' : 'Set up sign-in codes'}</Button>}
    {err && <p role="alert" className="mt-3 rounded-xl bg-neg-soft p-3 font-medium text-neg">{err}</p>}</Panel>
}
