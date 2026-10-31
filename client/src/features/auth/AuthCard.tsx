import type { ReactNode } from 'react'
import { Link } from 'react-router'

/** The one-card page used before the workspace opens (device check, forced password change), on the login backdrop. */
export function AuthCard({ kicker, label, children, footer }: { kicker: string; label: string; children: ReactNode; footer: ReactNode }) {
  return <main className="relative grid min-h-dvh overflow-hidden bg-[var(--login-backdrop)] px-4 py-8 font-sans text-ink sm:px-6">
    <div aria-hidden="true" className="pointer-events-none absolute -top-28 -left-32 size-96 rounded-full bg-[var(--login-glow-a)] blur-3xl" />
    <div aria-hidden="true" className="pointer-events-none absolute -right-28 -bottom-40 size-[32rem] rounded-full bg-[var(--login-glow-b)] blur-3xl" />
    <section className="relative m-auto w-full max-w-[520px] rounded-[28px] bg-surface px-6 py-9 text-center shadow-[var(--login-shadow)] sm:px-10 sm:py-11" aria-label={label}>
      <span className="font-brand text-[11px] font-bold tracking-[.2em] text-accent">{kicker}</span>
      <div className="mt-7">{children}</div>
      <div className="mt-9 border-t border-line-soft pt-5 text-[11px] leading-5 text-muted">{footer}</div>
    </section>
  </main>
}

export const legalLinks = <>See the <Link to="/terms" className="font-bold text-ink-soft underline underline-offset-[3px] hover:text-accent">Terms</Link> and <Link to="/privacy" className="font-bold text-ink-soft underline underline-offset-[3px] hover:text-accent">Privacy Policy</Link>.</>

export const authField = 'w-full rounded-xl border border-line bg-input px-4 py-3 text-[13px] text-ink outline-none transition-colors placeholder:text-muted focus:border-[var(--focus-line)] focus:ring-2 focus:ring-accent-soft'
export const authPrimary = 'group flex w-full cursor-pointer items-center justify-between rounded-xl bg-[#0a21c0] px-5 py-4 text-[13px] font-bold text-white shadow-[0_8px_18px_#0a21c030] transition-colors hover:bg-[#071889] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)] disabled:cursor-wait disabled:opacity-50'
