import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { ArrowRight, Eye, EyeOff, LockKeyhole, UserRound } from 'lucide-react'
import { AuthError, useAuth } from '../../state/auth'
import { useDevice } from '../device/DeviceContext'
import { BrandLockup } from '../../shared/components/Brand'

const legalLink = 'font-bold text-ink-soft underline decoration-line underline-offset-[3px] transition-colors hover:text-accent hover:decoration-current focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]'

export function LoginPage() {
  const { status, profile, login } = useAuth()
  const { recheck } = useDevice()
  const navigate = useNavigate()
  const location = useLocation()
  const switching = new URLSearchParams(location.search).has('switch')
  const signedOut = new URLSearchParams(location.search).has('signed-out')
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (status === 'signed-in') return <Navigate to={profile?.workspaces[0]?.path ?? '/'} replace />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    // Hidden again on submit, so a shared screen never keeps showing it after a failed attempt.
    setShowPassword(false)
    setBusy(true)
    setError('')
    try {
      await login(loginId, password)
      navigate('/', { replace: true })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Sign-in failed.')
      // The device lost its approval meanwhile: the request screen takes over.
      if (failure instanceof AuthError && failure.code === 'device_not_approved') void recheck()
    } finally { setBusy(false) }
  }

  return <main className="relative grid min-h-dvh overflow-hidden bg-[var(--login-backdrop)] px-4 py-8 font-sans text-ink sm:px-6 lg:px-10">
    <div aria-hidden="true" className="pointer-events-none absolute -top-28 -left-32 size-96 rounded-full bg-[var(--login-glow-a)] blur-3xl" />
    <div aria-hidden="true" className="pointer-events-none absolute -right-28 -bottom-40 size-[32rem] rounded-full bg-[var(--login-glow-b)] blur-3xl" />
    <section className="relative m-auto grid w-full max-w-[1120px] overflow-hidden rounded-[30px] bg-surface p-2.5 shadow-[var(--login-shadow)] lg:min-h-[660px] lg:grid-cols-[1.03fr_0.97fr]" aria-label="Sign in">
      <div className="relative isolate flex min-h-[300px] flex-col overflow-hidden rounded-[23px] bg-[radial-gradient(circle_at_72%_40%,#4969ec_0%,#122fba_39%,#081b61_74%,#071740_100%)] p-6 text-white sm:p-8 lg:min-h-[640px] lg:p-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[linear-gradient(#ffffff12_1px,transparent_1px),linear-gradient(90deg,#ffffff12_1px,transparent_1px)] bg-[size:42px_42px] opacity-35" />
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-12 size-80 rounded-full bg-[#9baeff]/25 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 -left-16 size-80 rounded-full bg-[#48d5ed]/15 blur-3xl" />
        <div className="relative z-10 flex items-center gap-3.5"><BrandLockup variant="hero" /></div>
        <div className="pointer-events-none absolute top-5 right-[-50px] h-[260px] w-[290px] opacity-85 sm:top-7 sm:right-4 lg:top-[118px] lg:right-[-8px] lg:h-[340px] lg:w-[400px]" aria-hidden="true">
          <div className="absolute top-[7%] left-[7%] size-[86%] rounded-full border border-white/20" />
          <div className="absolute top-[19%] left-[19%] size-[62%] rounded-full border border-white/20" />
          <div className="absolute top-[31%] left-[31%] size-[38%] rounded-full border border-white/20" />
          <div className="absolute top-[46%] left-[3%] h-[8%] w-[94%] -rotate-[33deg] rounded-full bg-[linear-gradient(180deg,#c1d7ff_0%,#4778e9_30%,#082480_75%,#071b5d_100%)] shadow-[0_16px_25px_#03134a99]" />
          <div className="absolute top-[46%] left-[3%] h-[8%] w-[94%] rotate-[56deg] rounded-full bg-[linear-gradient(180deg,#c1d7ff_0%,#4778e9_30%,#082480_75%,#071b5d_100%)] shadow-[0_16px_25px_#03134a99]" />
          <div className="absolute top-[34%] left-[34%] grid size-[32%] place-items-center rounded-[27%] border border-[#a9c2ff]/70 bg-[radial-gradient(circle_at_32%_28%,#a9c8ff_0%,#3163df_31%,#1132a4_68%,#071b5e_100%)] shadow-[inset_0_2px_12px_#e8f2ff88,0_18px_32px_#03134aaa]">
            <div className="grid size-[48%] place-items-center rounded-full border-[9px] border-[#0c2b9b] bg-[#091c65] shadow-[inset_0_6px_9px_#0008,0_2px_4px_#d9e7ff88] sm:border-[12px]"><div className="size-[27%] rounded-full bg-[#8caeff]" /></div>
          </div>
          <span className="absolute top-[13%] right-[14%] size-2 rounded-full bg-white shadow-[0_0_16px_#fff]" />
          <span className="absolute right-[12%] bottom-[12%] size-1.5 rounded-full bg-cyan-200 shadow-[0_0_14px_#a5f3fc]" />
          <span className="absolute bottom-[17%] left-[15%] size-1 rounded-full bg-white/80" />
        </div>
        <div className="relative z-10 mt-auto max-w-[440px] pt-36 sm:pt-40 lg:pt-0">
          <span className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-[10px] font-bold tracking-[.13em] text-white/90 ring-1 ring-white/20 backdrop-blur-sm"><span className="size-1.5 rounded-full bg-[#71e8ff]" /> ONE CONNECTED WORKSPACE</span>
          <h2 className="max-w-[390px] text-[32px] leading-[1.08] font-extrabold tracking-[-.055em] sm:text-[40px] lg:text-[48px]">Every part has a history.</h2>
          <p className="mt-4 max-w-[360px] text-[12px] leading-[1.8] text-white/75 sm:text-[13px]">From design lists to production planning, keep each change clear and every handoff connected.</p>
          <div className="mt-7 hidden items-center gap-3 border-t border-white/20 pt-5 text-[10px] font-bold tracking-[.12em] text-white/65 lg:flex"><span>DESIGN</span><span className="h-px w-7 bg-white/35" /><span>PROCUREMENT</span><span className="h-px w-7 bg-white/35" /><span>PRODUCTION</span></div>
        </div>
      </div>
      <div className="flex min-w-0 flex-col justify-center px-5 py-10 sm:px-10 lg:px-[clamp(2.5rem,5vw,5.5rem)] lg:py-14">
        <div className="mx-auto w-full max-w-[390px]">
          <div className="mb-9 flex items-center justify-between gap-3"><span className="font-brand text-[11px] font-bold tracking-[.2em] text-accent">DENSO TECH / ACCESS</span><span className="rounded-full bg-accent-soft px-3 py-1.5 text-[10px] font-bold text-accent">WORKSPACE</span></div>
          <h1 className="text-[34px] leading-tight font-extrabold tracking-[-.055em] text-ink sm:text-[40px]">{switching ? 'Switch account.' : 'Welcome back.'}</h1>
          <p className="mt-3 text-[13px] leading-6 text-muted">{switching ? 'Sign in with the login ID and password for your next account.' : 'Sign in to continue where your team left off.'}</p>
          {signedOut && <p role="status" className="mt-5 rounded-xl bg-positive-soft px-4 py-3 text-xs font-semibold text-positive-ink">You have signed out successfully.</p>}
          <form onSubmit={submit} className="mt-9 space-y-5">
            <label className="block text-[11px] font-bold text-ink-soft">Login ID<div className="mt-2 flex items-center gap-3 rounded-xl border border-line bg-input px-4 transition-colors focus-within:border-[var(--focus-line)] focus-within:ring-2 focus-within:ring-accent-soft"><UserRound size={17} className="shrink-0 text-muted" /><input className="w-full min-w-0 bg-transparent py-3.5 text-[13px] text-ink outline-none placeholder:text-muted" autoComplete="username" placeholder="Enter your login ID" value={loginId} onChange={(event) => setLoginId(event.target.value)} required /></div></label>
            {/* aria-labelledby keeps the toggle's label out of the field's name. Visible text is never spell-checked
                (Edge/Chrome send it to a cloud service) or auto-capitalised; Edge's own reveal eye is hidden. */}
            <label className="block text-[11px] font-bold text-ink-soft"><span id="login-password-label">Password</span><div className="mt-2 flex items-center gap-3 rounded-xl border border-line bg-input pr-1.5 pl-4 transition-colors focus-within:border-[var(--focus-line)] focus-within:ring-2 focus-within:ring-accent-soft"><LockKeyhole size={17} className="shrink-0 text-muted" /><input id="login-password" aria-labelledby="login-password-label" className="w-full min-w-0 bg-transparent py-3.5 text-[13px] text-ink outline-none placeholder:text-muted [&::-ms-reveal]:hidden" type={showPassword ? 'text' : 'password'} autoComplete="current-password" spellCheck={false} autoCapitalize="none" autoCorrect="off" placeholder="Enter your password" value={password} onChange={(event) => setPassword(event.target.value)} required />
              <button type="button" aria-controls="login-password" aria-label={showPassword ? 'Hide password' : 'Show password'} title={showPassword ? 'Hide password' : 'Show password'} onMouseDown={(event) => event.preventDefault()} onClick={() => setShowPassword((shown) => !shown)} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-accent-soft hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]">{showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></div></label>
            <PersistentMessage scope="login-error" text={error} onDismiss={() => setError('')} className="rounded-xl bg-danger-soft p-3 text-xs leading-relaxed text-danger-ink" />
            <button disabled={busy} className="group flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#0a21c0] px-5 py-4 text-[13px] font-bold text-white shadow-[0_8px_18px_#0a21c030] transition-colors hover:bg-[#071889] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)] disabled:cursor-wait disabled:opacity-50"><span>{busy ? 'Signing in…' : 'Sign in to workspace'}</span><ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" /></button>
          </form>
          <div className="mt-9 border-t border-line-soft pt-5 text-[11px] leading-5 text-muted">
            <p>Your workspace and permissions are assigned to your account.</p>
            <p className="mt-1">By signing in, you agree to the <Link to="/terms" className={legalLink}>Terms of Service</Link> and <Link to="/privacy" className={legalLink}>Privacy Policy</Link>.</p>
          </div>
        </div>
      </div>
    </section>
  </main>
}
