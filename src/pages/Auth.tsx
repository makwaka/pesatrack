import { useState, type FormEvent, type ReactNode } from 'react'
import { plainError, previewAvailable, supabase } from '../lib/backend'
import { Button } from '../components/ui'

/** Where links in emails lead back to. */
const home = location.origin + import.meta.env.BASE_URL.replace(/\/$/, '')
type Mode = 'in' | 'up' | 'forgot' | 'reset'
const copy: Record<Mode, [string, string]> = { in: ['Sign in', 'Sign in'], up: ['Create your account', 'Create account'], forgot: ['Reset your password', 'Email me a reset link'], reset: ['Choose a new password', 'Save new password'] }
const LinkBtn = ({ children, onClick }: { children: ReactNode; onClick(): void }) => <button type="button" onClick={onClick} className="min-h-10 font-semibold text-brand underline-offset-4 hover:underline">{children}</button>

export function AuthPage({ resetting, onReset, openPreview, openDemo, openOffline, previewError }: { openOffline?(): void; openDemo(): void; resetting: boolean; onReset(): void; openPreview(): void; previewError: string }) {
  const [mode, setMode] = useState<Mode>(resetting ? 'reset' : 'in'), [email, setEmail] = useState(''), [pw, setPw] = useState(''), [show, setShow] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ bad?: boolean; text: string } | null>(null)
  const go = (m: Mode) => { setMode(m); setMsg(null); setPw('') }
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (!supabase) return
    if (mode !== 'reset' && !/^\S+@\S+\.\S+$/.test(email.trim())) return setMsg({ bad: true, text: 'Enter a valid email address' })
    if (mode !== 'forgot' && !pw) return setMsg({ bad: true, text: 'Enter your password' })
    if ((mode === 'up' || mode === 'reset') && pw.length < 10) return setMsg({ bad: true, text: 'Use at least 10 characters for your password' })
    setBusy(true); setMsg(null); const a = supabase.auth, em = email.trim(), back = { redirectTo: home }
    try {
      if (mode === 'in') { const { error } = await a.signInWithPassword({ email: em, password: pw }); if (error) throw error }
      if (mode === 'up') { const { data, error } = await a.signUp({ email: em, password: pw, options: { emailRedirectTo: home } }); if (error) throw error; if (!data.session) setMsg({ text: `Check ${em} for a link to confirm your account, then sign in.` }) }
      if (mode === 'forgot') { const { error } = await a.resetPasswordForEmail(em, back); if (error) throw error; setMsg({ text: `If ${em} has an account, a reset link is on its way.` }) }
      if (mode === 'reset') { const { error } = await a.updateUser({ password: pw }); if (error) throw error; onReset() }
    } catch (x) { const m = (x as Error).message; setMsg({ bad: true, text: /invalid login/i.test(m) ? 'That email and password do not match.' : plainError(m) }) } finally { setBusy(false) }
  }
  return <main className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
    <div className="flex flex-col justify-between gap-10 bg-[#1b6146] px-6 py-8 text-white sm:px-12 lg:py-14">
      <div className="flex items-center gap-3 text-xl font-extrabold"><img src={import.meta.env.BASE_URL + 'icon.svg'} alt="" className="size-10 rounded-lg ring-1 ring-white/30" />PesaTrack</div>
      <div><p className="max-w-lg text-4xl leading-tight font-extrabold tracking-tight sm:text-5xl">Track your money. Build your future.</p><p className="mt-4 max-w-md text-lg text-white/80 max-lg:hidden">What you have, what you have invested, and who still owes you, in one place.</p></div>
      <p className="max-w-md text-sm text-white/80 max-lg:hidden">PesaTrack keeps records only. It never moves money and never asks for an M-Pesa PIN or a banking password.</p>
    </div>
    <div className="flex items-start justify-center px-6 py-10 sm:items-center"><div className="w-full max-w-sm">
      {supabase ? <form noValidate onSubmit={submit} className="space-y-4">
        <h1 className="text-2xl font-extrabold">{copy[mode][0]}</h1>
        {mode !== 'reset' && <div><label className="mb-1 block font-semibold" htmlFor="em">Email</label><input id="em" type="email" autoComplete="email" className="input" value={email} onChange={e => setEmail(e.target.value)} /></div>}
        {mode !== 'forgot' && <div><div className="mb-1 flex items-center justify-between"><label className="font-semibold" htmlFor="pw">{mode === 'reset' ? 'New password' : 'Password'}</label><button type="button" className="text-sm font-semibold text-muted" onClick={() => setShow(s => !s)}>{show ? 'Hide' : 'Show'}</button></div>
          <input id="pw" type={show ? 'text' : 'password'} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} className="input" value={pw} onChange={e => setPw(e.target.value)} />{mode !== 'in' && <p className="mt-1 text-sm text-muted">At least 10 characters</p>}</div>}
        {msg && <p role={msg.bad ? 'alert' : 'status'} className={`rounded-xl p-3 font-medium ${msg.bad ? 'bg-neg-soft text-neg' : 'bg-brand-soft'}`}>{msg.text}</p>}
        <Button type="submit" look="primary" className="w-full" disabled={busy}>{busy ? 'One moment…' : copy[mode][1]}</Button>
        {mode !== 'reset' && <div className="flex flex-wrap justify-between gap-x-4">{mode === 'in' ? <><LinkBtn onClick={() => go('up')}>Create an account</LinkBtn><LinkBtn onClick={() => go('forgot')}>Forgot password?</LinkBtn></> : <LinkBtn onClick={() => go('in')}>Back to sign in</LinkBtn>}</div>}
      </form> : import.meta.env.PROD ? <div><h1 className="text-2xl font-extrabold">Accounts are not open yet</h1><p className="mt-2 text-muted">This copy of PesaTrack is not connected to a database, so you cannot sign in or save records here. The demo below has everything to look around in.</p></div> : <div><h1 className="text-2xl font-extrabold">Connect your database</h1><p className="mt-2 text-muted">Sign-in needs a Supabase project. Copy <b>.env.example</b> to <b>.env.local</b>, add the project URL and publishable key, then restart the app.</p></div>}
      {mode !== 'reset' && <div className="mt-8 border-t border-line pt-5"><p className="font-bold">Just looking?</p><p className="mb-3 text-sm text-muted">Explore made-up finances. No account needed, and nothing is kept when you leave. The first time downloads about 6 MB.</p><Button onClick={openDemo}>Try the demo</Button></div>}
      {mode !== 'reset' && openOffline && <div className="mt-5 border-t border-line pt-5"><p className="font-bold">No connection?</p><p className="mb-3 text-sm text-muted">Note a transaction with your offline PIN. It is sent after you next sign in.</p><Button onClick={openOffline}>Add offline</Button></div>}
      {previewError && <p role="alert" className="mt-3 rounded-xl bg-neg-soft p-3 font-medium text-neg">{previewError}</p>}
      {previewAvailable && <div className="mt-5 rounded-xl bg-sunk p-4"><p className="font-bold">Development preview</p><p className="mb-3 text-sm text-muted">Runs the same database inside this browser, with no sign-in. It is not encrypted, so use made-up figures.</p><Button onClick={openPreview}>Open on-device preview</Button></div>}
    </div></div>
  </main>
}
