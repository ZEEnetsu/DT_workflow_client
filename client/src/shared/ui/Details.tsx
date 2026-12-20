import type { ReactNode } from 'react'
import { Mark, Nil, type Signal } from './Status'

/** One part of a panel or a window, under its heading. */
export function Section({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return <section className="pn-sec"><h3>{title}{aside}</h3>{children}</section>
}

/** What is known about one thing: the quiet name of each fact, and the fact below it. Two beside each other where there is room. */
export function Facts({ items, className = '' }: { items: readonly (readonly [label: ReactNode, value: ReactNode] | false | '' | null | undefined)[]; className?: string }) {
  return <dl className={`pn-dl ${className}`}>{items.map((item, index) => item && <div key={index}><dt>{item[0]}</dt><dd>{item[1] || <Nil />}</dd></div>)}</dl>
}

/** Two to four numbers that belong together, e.g. ordered, received and pending. */
export function Figures({ items, label }: { items: readonly (readonly [label: string, value: ReactNode])[]; label?: string }) {
  return <dl className="ui-figures" aria-label={label}>{items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
}

/** What a decision leads to, one line for each effect. */
export function Effects({ children, label = 'What happens' }: { children: ReactNode; label?: string }) {
  return <ul className="pn-rows" aria-label={label}>{children}</ul>
}
export function Effect({ signal = 'idle', children }: { signal?: Signal; children: ReactNode }) {
  return <li><Mark signal={signal} /><div>{children}</div></li>
}

/** An email exactly as the vendor will read it. */
export function MailPreview({ subject, html, title = 'Email preview' }: { subject: string; html: string; title?: string }) {
  return <div className="ui-mail"><p>{subject}</p><iframe title={title} sandbox="" srcDoc={html} /></div>
}
