import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ArrowLeft } from 'lucide-react'
import { useAuth } from '../../state/auth'

export type LegalDoc = 'privacy' | 'terms'
interface Section { title: string; body: ReactNode }

const EFFECTIVE = '9 October 2026'

// Plain statements of what this application actually stores and shares; review with counsel before relying on them.
const documents: Record<LegalDoc, { title: string; intro: string; sections: Section[] }> = {
  privacy: {
    title: 'Privacy Policy',
    intro: 'This policy explains what the Denso Tech workflow application records about the people who use it, why, and who can see it. The application is an internal tool for Denso Tech staff; it is not offered to the public.',
    sections: [
      { title: 'What we collect', body: <ul>
        <li><b>Account details</b>: login ID, display name and assigned roles. Passwords are stored only as one-way hashes and are never readable.</li>
        <li><b>Sign-in records</b>: time, IP address and browser type of each sign-in, sign-out and failed attempt, and of each active session.</li>
        <li><b>Work records</b>: projects, parts, drawings, quotations, orders and vendor contacts you enter or import, with your name, role, reason and time against every change.</li>
      </ul> },
      { title: 'How we use it', body: 'To sign you in, apply the permissions of your role, keep a dependable history of every part, and send requests for quotation and purchase orders to vendors. We do not use it for advertising, profiling or any purpose unrelated to Denso Tech operations, and we never sell it.' },
      { title: 'Cookies and browser storage', body: 'One essential cookie keeps you signed in; it expires after a period of inactivity or when you sign out. Your browser also remembers your theme and last selected machine. There are no analytics, tracking or advertising cookies.' },
      { title: 'Who processes it', body: <ul>
        <li><b>DigitalOcean</b> hosts the application and its database.</li>
        <li><b>Cloudinary</b> stores uploaded drawings and pictures privately; files open only through this application.</li>
        <li><b>Google</b> (Gmail and Drive) sends vendor emails and shares each drawing only with the vendors it is emailed to.</li>
      </ul> },
      { title: 'Retention', body: 'Work records and their change history are kept for as long as Denso Tech needs them for production, quality and audit purposes, including in regular private backups. Disabled accounts remain in the history so earlier changes stay attributable.' },
      { title: 'Security', body: 'Traffic is encrypted over HTTPS, access is limited by role, files are private, and the database is not reachable from the internet. No system is completely secure; report anything suspicious to your administrator straight away.' },
      { title: 'Your choices', body: 'You may ask your administrator what is recorded about you, and to correct your account details. Change history cannot be edited or erased, because it forms the audit trail of company work.' },
      { title: 'Changes', body: 'We will update the effective date above when this policy changes. Continuing to use the application after a change means you accept the updated policy.' },
    ],
  },
  terms: {
    title: 'Terms of Service',
    intro: 'These terms apply to everyone who signs in to the Denso Tech workflow application. By signing in, you agree to them.',
    sections: [
      { title: 'Who may use it', body: 'Only people given an account by Denso Tech, for Denso Tech work. Access ends when your role or engagement ends, or when an administrator disables your account.' },
      { title: 'Your account', body: 'Your account is personal. Keep your password private, do not share your sign-in or use anyone else’s, and sign out on shared computers. You are responsible for actions taken with your account.' },
      { title: 'Acceptable use', body: <ul>
        <li>Enter accurate information and give a genuine reason when one is asked for.</li>
        <li>Do not try to reach data or functions outside your role, or to bypass any security control.</li>
        <li>Upload only files you are authorised to share, and never upload malicious content.</li>
      </ul> },
      { title: 'Confidentiality', body: 'Drawings, prices, vendor details and project information are confidential to Denso Tech. Use them only for your work and do not copy, download or share them beyond what that work requires.' },
      { title: 'Vendor communication', body: 'Requests for quotation and purchase orders sent from the application are issued on behalf of Denso Tech. Send them only within your authority, and check recipients and content before sending.' },
      { title: 'Records and monitoring', body: 'Every change is recorded with your name, role, time and reason, and sign-in activity is logged. These records may be reviewed for audit, quality and security purposes.' },
      { title: 'Availability', body: 'The application is provided as is. We aim to keep it available and accurate, but maintenance, outages or errors can occur; verify critical information before acting on it.' },
      { title: 'Suspension and changes', body: 'Denso Tech may suspend any account that breaks these terms. We may update these terms and will change the effective date above when we do.' },
    ],
  },
}

export function LegalPage({ doc }: { doc: LegalDoc }) {
  const { status } = useAuth()
  const { title, intro, sections } = documents[doc]
  return <main className="relative grid min-h-dvh overflow-hidden bg-[var(--login-backdrop)] px-4 py-8 font-sans text-ink sm:px-6 lg:px-10">
    <div aria-hidden="true" className="pointer-events-none absolute -top-28 -left-32 size-96 rounded-full bg-[var(--login-glow-a)] blur-3xl" />
    <div aria-hidden="true" className="pointer-events-none absolute -right-28 -bottom-40 size-[32rem] rounded-full bg-[var(--login-glow-b)] blur-3xl" />
    <article className="relative mx-auto w-full max-w-[820px] self-start rounded-[30px] bg-surface px-5 py-10 shadow-[var(--login-shadow)] sm:px-10 lg:px-16 lg:py-14">
      <div className="mb-9 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[10px] font-extrabold tracking-[.18em] text-accent">DENSO TECH / LEGAL</span>
        <nav aria-label="Legal documents" className="flex gap-1">
          {(Object.keys(documents) as LegalDoc[]).map((key) => <Link key={key} to={`/${key}`} aria-current={key === doc ? 'page' : undefined} className={`rounded-full px-3 py-1.5 text-[10px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)] ${key === doc ? 'bg-accent-soft text-accent' : 'text-muted hover:text-accent'}`}>{documents[key].title.toUpperCase()}</Link>)}
        </nav>
      </div>
      <h1 className="text-[34px] leading-tight font-extrabold tracking-[-.055em] text-ink sm:text-[40px]">{title}</h1>
      <p className="mt-2 text-[11px] font-bold text-ink-soft">Effective {EFFECTIVE}</p>
      <p className="mt-4 text-[13px] leading-6 text-muted">{intro}</p>
      <ol className="mt-9 space-y-7">
        {sections.map(({ title: heading, body }, index) => <li key={heading} className="grid gap-x-4 sm:grid-cols-[28px_1fr]">
          <span aria-hidden="true" className="pt-0.5 text-[10px] font-extrabold tracking-[.18em] text-accent">{String(index + 1).padStart(2, '0')}</span>
          <section>
            <h2 className="text-[15px] font-extrabold tracking-[-.02em] text-ink">{heading}</h2>
            <div className="mt-2 text-[13px] leading-6 text-muted [&_b]:font-bold [&_b]:text-ink-soft [&_li]:relative [&_li]:pl-4 [&_li]:before:absolute [&_li]:before:top-[.7em] [&_li]:before:left-0 [&_li]:before:size-1 [&_li]:before:rounded-full [&_li]:before:bg-accent [&_ul]:space-y-1.5">{body}</div>
          </section>
        </li>)}
      </ol>
      <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-5 text-[11px] leading-5 text-muted">
        <span>Questions? Contact the administrator who issued your account.</span>
        <Link to="/" className="group inline-flex items-center gap-1.5 font-bold text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-line)]"><ArrowLeft size={14} className="transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none" />{status === 'signed-in' ? 'Back to workspace' : 'Back to sign in'}</Link>
      </div>
    </article>
  </main>
}
