import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Check, Copy, MonitorX, RefreshCw, ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react'
import { AuthCard, authField as field, authPrimary as primary, legalLinks } from '../auth/AuthCard'
import { useDevice, type DeviceCheck } from './DeviceContext'

const POLL_MS = 10_000
const istTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

type Tone = 'accent' | 'warning' | 'danger'
const TONES: Record<Tone, { mark: string; ring: string }> = {
  accent: { mark: 'bg-accent-soft text-accent', ring: 'bg-accent/25' },
  warning: { mark: 'bg-warning-soft text-warning-ink', ring: 'bg-warning/30' },
  danger: { mark: 'bg-danger-soft text-danger-ink', ring: 'bg-danger/25' },
}

/** The device mark; rings spread from it while the screen waits on the Developer. */
function Mark({ icon: Icon, tone, waiting }: { icon: typeof ShieldAlert; tone: Tone; waiting: boolean }) {
  return <div className="relative mx-auto grid size-20 place-items-center" aria-hidden="true">
    {waiting && <>
      <span className={`absolute inset-0 rounded-full ${TONES[tone].ring} motion-safe:animate-device-ping`} />
      <span className={`absolute inset-0 rounded-full ${TONES[tone].ring} motion-safe:animate-device-ping [animation-delay:1.3s]`} />
    </>}
    <span className={`relative grid size-16 place-items-center rounded-[22px] ${TONES[tone].mark} shadow-[var(--shadow-card)]`}><Icon size={30} strokeWidth={2.1} /></span>
  </div>
}

/** The code split into tiles, easy to read out over the phone. */
function CodeTiles({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch { /* The code is on screen to read out anyway. */ }
  }
  return <div className="mt-7">
    <div className="flex items-center justify-center gap-1.5" aria-label={`Request code ${code.split('').join(' ')}`} role="img">
      {code.split('').map((char, index) => char === '-'
        ? <span key={index} className="mx-1 h-1 w-4 rounded-full bg-line" />
        : <span key={index} className="grid h-14 w-11 place-items-center rounded-xl border border-line bg-surface-soft font-mono text-[26px] font-extrabold text-ink shadow-[inset_0_-2px_0_var(--line)] max-[420px]:h-12 max-[420px]:w-9 max-[420px]:text-[22px]">{char}</span>)}
    </div>
    <button type="button" onClick={() => void copy()} className="mx-auto mt-3 flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-bold text-accent transition-colors hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-[var(--focus-line)]">
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}{copied ? 'Copied' : 'Copy code'}
    </button>
  </div>
}

function Frame({ children }: { children: React.ReactNode }) {
  return <AuthCard kicker="DENSO TECH / DEVICE CHECK" label="Device check" footer={<>Only devices approved by your Developer can open the workflow. {legalLinks}</>}>{children}</AuthCard>
}

/**
 * What an unapproved browser sees instead of the sign-in: a short request (name and note), then the code to read
 * out to the Developer. It checks every 10 seconds and opens the sign-in once the device is approved.
 */
export function RequestScreen({ onContinue }: { onContinue?: () => void }) {
  const { check, recheck, request } = useDevice()
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const state = check.status === 'ready' ? check.device.state : undefined
  const waiting = state === 'pending' || state === 'changed'

  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => { void recheck() }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [waiting, recheck])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await request(name, note)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not send the request.')
    } finally { setBusy(false) }
  }

  if (check.status === 'failed') return <Frame>
    <Mark icon={MonitorX} tone="danger" waiting={false} />
    <h1 className="mt-6 text-[28px] leading-tight font-extrabold tracking-[-.04em]">Can't check this device</h1>
    <p className="mt-3 text-[13px] leading-6 text-muted">{check.error}</p>
    <div className="mt-7 grid gap-3">
      <button type="button" className={primary} onClick={() => void recheck()}><span>Try again</span><RefreshCw size={17} /></button>
      {onContinue && <button type="button" className="cursor-pointer rounded-xl px-4 py-2.5 text-[12px] font-bold text-accent hover:bg-accent-soft" onClick={onContinue}>Continue to sign-in</button>}
    </div>
  </Frame>

  if (state === 'revoked') return <Frame>
    <Mark icon={ShieldX} tone="danger" waiting={false} />
    <h1 className="mt-6 text-[28px] leading-tight font-extrabold tracking-[-.04em]">This device was revoked</h1>
    <p className="mt-3 text-[13px] leading-6 text-muted">It can no longer open the workflow. Ask your Developer if you still need access from this computer.</p>
  </Frame>

  if (waiting && check.status === 'ready') {
    const { code, codeExpiresAt } = check.device
    const changed = state === 'changed'
    return <Frame>
      <Mark icon={changed ? ShieldAlert : ShieldCheck} tone={changed ? 'warning' : 'accent'} waiting />
      <h1 className="mt-6 text-[28px] leading-tight font-extrabold tracking-[-.04em]">{changed ? 'This device changed' : 'Waiting for approval'}</h1>
      <p className="mt-3 text-[13px] leading-6 text-muted">{changed
        ? 'Something about this computer changed since it was approved, such as its graphics card or processor. Send this code to your Developer to approve it again.'
        : 'Send this code to your Developer by phone or WhatsApp. The sign-in opens here by itself once the device is approved.'}</p>
      {code && <CodeTiles code={code} />}
      <p className="mt-5 flex items-center justify-center gap-2 text-[11px] font-semibold text-muted" role="status"><span className="size-1.5 rounded-full bg-positive-ink motion-safe:animate-pulse" aria-hidden="true" />Checking every few seconds{codeExpiresAt ? ` · code valid until ${istTime.format(new Date(codeExpiresAt))} IST` : ''}</p>
    </Frame>
  }

  return <Frame>
    <Mark icon={ShieldAlert} tone="accent" waiting={false} />
    <h1 className="mt-6 text-[28px] leading-tight font-extrabold tracking-[-.04em]">This device isn't approved</h1>
    <p className="mt-3 text-[13px] leading-6 text-muted">Ask your Developer for access. Tell them who you are; you'll get a code to read out to them.</p>
    <form onSubmit={submit} className="mt-8 grid gap-4 text-left">
      <label className="block text-[11px] font-bold text-ink-soft">Your name<input className={`${field} mt-2`} required maxLength={60} autoComplete="name" placeholder="e.g. Ravi Kumar" value={name} onChange={(event) => setName(event.target.value)} /></label>
      <label className="block text-[11px] font-bold text-ink-soft">Note <span className="font-semibold text-muted">(optional)</span><input className={`${field} mt-2`} maxLength={200} placeholder="e.g. PPC desk 2, first floor" value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <PersistentMessage scope="device-request-error" text={error} onDismiss={() => setError('')} className="rounded-xl bg-danger-soft p-3 text-xs leading-relaxed text-danger-ink" />
      <button disabled={busy} className={`${primary} mt-1`}><span>{busy ? 'Sending…' : 'Request approval'}</span><ArrowRight size={18} className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" /></button>
    </form>
  </Frame>
}

/** Before sign-in: the request screen while the lock is enforced and this browser isn't approved. */
export function needsRequest(check: DeviceCheck) {
  return check.status === 'ready' && check.device.mode === 'enforce' && check.device.state !== 'approved'
}
