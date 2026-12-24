import { Message } from '../../shared/ui/Message'
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { I } from '../../shared/ui/icons'
import { AuthError, useAuth } from '../../state/auth'
import { useDevice } from '../device/DeviceContext'
import { BrandLockup, ChevronMark } from '../../shared/components/Brand'

const legalLink = 'font-bold text-ink-soft underline decoration-line underline-offset-[3px] transition-colors hover:text-accent-ink hover:decoration-current focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]'
const stages = ['Design', 'Purchase', 'PPC', 'Quality', 'Assembly']

type Missing = { loginId?: string; password?: string }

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
  const [capsLock, setCapsLock] = useState(false)
  const [missing, setMissing] = useState<Missing>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const idRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  if (status === 'signed-in') return <Navigate to={profile?.workspaces[0]?.path ?? '/'} replace />

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    // Hidden again on submit, so a shared screen never keeps showing it after a failed attempt.
    setShowPassword(false)
    const empty: Missing = {
      ...(loginId.trim() ? {} : { loginId: 'Enter your Employee ID.' }),
      ...(password ? {} : { password: 'Enter your password.' }),
    }
    setMissing(empty)
    if (empty.loginId || empty.password) {
      (empty.loginId ? idRef : passwordRef).current?.focus()
      return
    }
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
  const readCaps = (event: KeyboardEvent<HTMLInputElement>) => setCapsLock(event.getModifierState('CapsLock'))

  return <main className="login">
    <div aria-hidden="true" className="login-bg login-bg-a" />
    <div aria-hidden="true" className="login-bg login-bg-b" />
    <section className="login-card" aria-label="Sign in">
      <div className="login-hero">
        <div className="login-art" aria-hidden="true"><span className="login-deep" /><span className="login-glow" /><span className="login-haze" /></div>
        <div className="login-brand"><BrandLockup variant="hero" /></div>
        <div className="login-copy">
          <p className="login-pill"><span className="login-faces" aria-hidden="true"><i>D</i><i>P</i><i>Q</i><i>A</i></span>Every team, one workflow</p>
          <h2 className="login-display">Every part has a history.</h2>
          <p className="login-blurb">From design lists to production planning, keep each change clear and every handoff connected.</p>
        </div>
      </div>

      <div className="login-side">
        <div className="login-col">
          <span className="login-mark"><ChevronMark /></span>
          <h1 className="login-title">{switching ? 'Switch account' : 'Welcome back'}</h1>
          <p className="login-lead">{switching ? 'Sign in with the Employee ID and password for your next account.' : 'Sign in to continue where your team left off.'}</p>
          {signedOut && <Message signal="done" className="login-note">You have signed out successfully.</Message>}
          <form onSubmit={submit} noValidate className="login-form">
            {/* The hints sit outside the label, so they never become part of the field's name. */}
            <div className="login-field">
              <label className="login-label">Employee ID
                <span className="login-input" data-invalid={missing.loginId ? '' : undefined}>
                  <input ref={idRef} autoComplete="username" spellCheck={false} autoCapitalize="none" placeholder="e.g. EMP-014" value={loginId} required
                    aria-invalid={missing.loginId ? true : undefined} aria-describedby={missing.loginId ? 'login-id-error' : undefined}
                    onChange={(event) => { setLoginId(event.target.value); setMissing((now) => ({ ...now, loginId: undefined })) }} />
                </span>
              </label>
              {missing.loginId && <p id="login-id-error" className="login-hint" data-s="problem"><I.alert size={14} aria-hidden="true" />{missing.loginId}</p>}
            </div>
            {/* aria-labelledby keeps the toggle's label out of the field's name. Visible text is never spell-checked
                (Edge/Chrome send it to a cloud service) or auto-capitalised; Edge's own reveal eye is hidden. */}
            <div className="login-field">
              <label className="login-label"><span id="login-password-label">Password</span>
                <span className="login-input" data-invalid={missing.password ? '' : undefined}>
                  <input ref={passwordRef} id="login-password" aria-labelledby="login-password-label" type={showPassword ? 'text' : 'password'} autoComplete="current-password" spellCheck={false} autoCapitalize="none" autoCorrect="off" placeholder="Enter your password" value={password} required
                    aria-invalid={missing.password ? true : undefined} aria-describedby={[missing.password && 'login-password-error', capsLock && 'login-caps'].filter(Boolean).join(' ') || undefined}
                    onKeyDown={readCaps} onKeyUp={readCaps} onBlur={() => setCapsLock(false)}
                    onChange={(event) => { setPassword(event.target.value); setMissing((now) => ({ ...now, password: undefined })) }} />
                  <button type="button" className="login-eye" aria-controls="login-password" aria-label={showPassword ? 'Hide password' : 'Show password'} title={showPassword ? 'Hide password' : 'Show password'} onMouseDown={(event) => event.preventDefault()} onClick={() => setShowPassword((shown) => !shown)}>{showPassword ? <I.eyeOff size={17} aria-hidden="true" /> : <I.eye size={17} aria-hidden="true" />}</button>
                </span>
              </label>
              {missing.password && <p id="login-password-error" className="login-hint" data-s="problem"><I.alert size={14} aria-hidden="true" />{missing.password}</p>}
              {capsLock && <p id="login-caps" className="login-hint" data-s="todo"><I.warn size={14} aria-hidden="true" />Caps Lock is on.</p>}
            </div>
            {error && <Message onClose={() => setError('')}>{error}</Message>}
            <button type="submit" disabled={busy} className="login-submit">{busy && <I.spin size={16} aria-hidden="true" />}{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
          <p className="login-help">No login yet? Ask your Developer for one.</p>
        </div>
        <footer className="login-foot">
          <p className="login-stages-cap">One workspace for</p>
          <ul className="login-stages">{stages.map((stage) => <li key={stage}>{stage}</li>)}</ul>
          <p className="login-legal">By signing in, you agree to the <Link to="/terms" className={legalLink}>Terms of Service</Link> and <Link to="/privacy" className={legalLink}>Privacy Policy</Link>.</p>
        </footer>
      </div>
    </section>
  </main>
}
