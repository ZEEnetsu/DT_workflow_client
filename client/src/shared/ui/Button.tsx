import type { ComponentProps } from 'react'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import { tw } from '../styles/classes'

/** One `main` on a page or in a window. `reject` is also the first step of a delete; `delete` is the final one. */
export type ButtonKind = 'main' | 'plain' | 'quiet' | 'approve' | 'rework' | 'reject' | 'delete'
const RECIPE: Record<ButtonKind, string> = {
  main: 'button-primary', plain: 'button-secondary', quiet: 'button-ghost',
  approve: 'button-approve', rework: 'button-rework', reject: 'button-reject', delete: 'button-delete',
}

/** The one button. While it works its width stays, a spinner takes the place of the label, and it can't be pressed twice. */
export function Button({ kind = 'plain', icon: Icon, busy = false, busyLabel = 'Working…', disabled, children, className = '', type = 'button', ...props }: ComponentProps<'button'> & { kind?: ButtonKind; icon?: LucideIcon; busy?: boolean; busyLabel?: string }) {
  return <button {...props} type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={`${tw(`button ${RECIPE[kind]}`)} ui-btn ${className}`}>
    {Icon && <Icon size={16} aria-hidden="true" />}<span>{children}</span>
    {busy && <><LoaderCircle className="ui-btn-spin" size={17} aria-hidden="true" /><span className="sr-only" role="status">{busyLabel}</span></>}
  </button>
}
