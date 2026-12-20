import { useId, type FormEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import { X } from 'lucide-react'
import { useModal } from '../components/Dialog'
import { tw } from '../styles/classes'
import { Mark, type Signal } from './Status'

/**
 * The one window over the page: title with one line of context, a body that scrolls, and a foot with a summary on the
 * left and the buttons on the right, the main one last. A `question` has only its two answers and no close button.
 * With `onSubmit` the whole window is a form, so Enter sends it. Escape closes it unless work is in progress.
 */
export function Window({ id, title, line, size = 'm', question, busy = false, initialFocus, summary, actions, closeLabel = 'Close', contained = false, describedBy, className = '', onClose, onSubmit, children }: {
  /** Its title gets this id plus `-title`. */
  id?: string
  title: ReactNode
  line?: ReactNode
  /** 440, 580, 720 or 880 px. */
  size?: 's' | 'm' | 'l' | 'xl'
  question?: Signal
  busy?: boolean
  initialFocus?: RefObject<HTMLElement | null>
  /** What will be saved, or a total. */
  summary?: ReactNode
  actions?: ReactNode
  closeLabel?: string
  /** Opened inside a sheet cell, a table row or another window: its presses and keys stay here. */
  contained?: boolean
  describedBy?: string
  className?: string
  onClose: () => void
  onSubmit?: (event: FormEvent) => void
  children?: ReactNode
}) {
  const own = useId(), name = `${id ?? own}-title`
  const modal = useModal(onClose, busy, initialFocus)
  const stop = contained ? (event: SyntheticEvent) => event.stopPropagation() : undefined
  const inside = <>
    <header className="ui-win-head">
      {question && <span className="ui-win-mark"><Mark signal={question} /></span>}
      <div><h2 id={name}>{title}</h2>{line && <p>{line}</p>}</div>
      {!question && <button type="button" className={tw('icon-button')} aria-label={closeLabel} disabled={busy} onClick={onClose}><X size={18} aria-hidden="true" /></button>}
    </header>
    <div className="ui-win-body">{children}</div>
    {(actions || summary) && <footer className="ui-win-foot">{summary && <div className="ui-win-sum">{summary}</div>}<div className="ui-win-actions">{actions}</div></footer>}
  </>
  return <dialog {...modal} onCancel={(event) => { stop?.(event); modal.onCancel(event) }} aria-modal="true" aria-labelledby={name} aria-describedby={describedBy}
    className={`ui-win ${className}`} data-size={question ? 's' : size} data-question={question} onClick={stop} onMouseDown={stop} onDoubleClick={stop} onKeyDown={stop}>
    {onSubmit ? <form className="ui-win-in" noValidate onSubmit={onSubmit}>{inside}</form> : <div className="ui-win-in">{inside}</div>}
  </dialog>
}

/** Fields that belong together, under a short heading. */
export function Group({ title, line, aside, label, children, columns = 1, className = '' }: { title?: ReactNode; line?: ReactNode; /** Beside the heading, e.g. how many are chosen. */ aside?: ReactNode; /** Its name for screen readers when that is not the title. */ label?: string; children: ReactNode; columns?: 1 | 2 | 3; className?: string }) {
  const id = useId()
  return <section className={`ui-group ${className}`} aria-label={label} aria-labelledby={title && !label ? id : undefined}>
    {title && <header><h3 id={id}>{title}{aside !== undefined && <small>{aside}</small>}</h3>{line && <p>{line}</p>}</header>}
    <div data-columns={columns}>{children}</div>
  </section>
}

/** Each value before and after, as every review shows it. With `count` its first line says how many there are. */
export function Changes({ items, label = 'Changes to save', count = false }: { items: { name: ReactNode; before?: ReactNode; after: ReactNode }[]; label?: string; count?: boolean }) {
  return <>{count && <b>{items.length} {items.length === 1 ? 'change' : 'changes'} to save</b>}<ul className="ui-changes" aria-label={label}>{items.map((item, index) => <li key={index}>
    <span>{item.name}</span>
    <span className="ui-change">{item.before !== undefined && <><s>{item.before || '—'}</s><i role="img" aria-label="to" /></>}<b>{item.after || '—'}</b></span>
  </li>)}</ul></>
}
