import type { ComponentProps, ReactNode } from 'react'

type InputProps = Omit<ComponentProps<'input'>, 'type' | 'children'>

/** A tick, with an optional second line that says what it does. */
export function Check({ children, line, className = '', ...props }: InputProps & { children?: ReactNode; line?: ReactNode }) {
  return <label className={`ui-check ${className}`}><input {...props} type="checkbox" /><span>{children}{line && <small>{line}</small>}</span></label>
}

/** One of two to four choices that need a line of explanation. The chosen one is light blue. */
export function ChoiceCard({ children, line, type = 'radio', className = '', ...props }: InputProps & { children: ReactNode; line?: ReactNode; type?: 'radio' | 'checkbox' }) {
  return <label className={`ui-card-pick ${className}`}><input {...props} type={type} /><span><b>{children}</b>{line && <small>{line}</small>}</span></label>
}

/** On or off at once, without saving. */
export function Switch({ children, line, className = '', ...props }: InputProps & { children?: ReactNode; line?: ReactNode }) {
  return <label className={`ui-check ui-switch ${className}`}><span>{children}{line && <small>{line}</small>}</span><input {...props} type="checkbox" role="switch" /></label>
}
