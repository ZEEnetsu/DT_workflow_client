import { cloneElement, isValidElement, useId, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { Eye, EyeOff, Minus, Plus } from 'lucide-react'
import { tw } from '../styles/classes'
import { Mark } from './Status'

interface ControlProps { className?: string; 'aria-invalid'?: unknown; 'aria-describedby'?: string }

/**
 * A label, its control and one line below: the error while there is one, else the hint. The control gets the field
 * look and is linked to that line for screen readers.
 */
export function Field({ label, hint, error, optional, aside, className = '', children }: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  optional?: boolean
  /** Beside the label, e.g. how many letters or words. */
  aside?: ReactNode
  className?: string
  children: ReactNode
}) {
  const id = useId()
  const line = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  const control = isValidElement<ControlProps>(children)
    ? cloneElement(children, {
      className: `${tw(`field-control ${children.type === 'textarea' ? 'field-textarea' : ''}`)} ${children.props.className ?? ''}`,
      ...(error !== undefined ? { 'aria-invalid': !!error } : {}),
      'aria-describedby': [children.props['aria-describedby'], line].filter(Boolean).join(' ') || undefined,
    }) : children
  return <div className={`ui-field ${className}`}>
    <label><span className="ui-field-label">{label}{optional ? <small>Optional</small> : aside !== undefined && <small>{aside}</small>}</span>{control}</label>
    <FieldError id={`${id}-error`}>{error}</FieldError>
    {!error && hint && <p id={`${id}-hint`} className="ui-field-hint">{hint}</p>}
  </div>
}

/** What is wrong with one field, right below it. */
export function FieldError({ id, children }: { id?: string; children?: ReactNode }) {
  return children ? <p id={id} role="alert" className="ui-field-error" data-s="problem"><Mark signal="problem" /><span>{children}</span></p> : null
}

/** A sign or a unit inside the field, such as ₹ or min. What the field passes on goes to the input. */
export function Affix({ before, after, children, ...rest }: { before?: ReactNode; after?: ReactNode; children: ReactElement<ControlProps> } & ControlProps) {
  return <span className="ui-affix" data-before={before ? '' : undefined} data-after={after ? '' : undefined}>
    {before && <i aria-hidden="true">{before}</i>}
    {cloneElement(children, { ...rest, className: `${rest.className ?? ''} ${children.props.className ?? ''}` })}
    {after && <i aria-hidden="true">{after}</i>}
  </span>
}

/** A whole number with one less and one more; typing works as before. */
export function Quantity({ className = '', ref, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const input = useRef<HTMLInputElement | null>(null)
  const step = (by: 1 | -1) => {
    const node = input.current!
    if (by > 0) node.stepUp(); else node.stepDown()
    const value = node.value
    // Back to what React knows, then in as if typed, so the field's own change event runs.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value)
    node.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const value = props.value === '' || props.value === undefined ? undefined : Number(props.value)
  const off = props.disabled
  return <span className="ui-qty">
    {/* First in the code, so a label around it names the input and not "One less"; the order is set in controls.css. */}
    <input inputMode="numeric" {...props} type="number" className={className} ref={(node) => { input.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node }} />
    <button type="button" tabIndex={-1} aria-label="One less" disabled={off || (value !== undefined && props.min !== undefined && value <= Number(props.min))} onClick={(event) => { event.preventDefault(); step(-1) }}><Minus size={15} aria-hidden="true" /></button>
    <button type="button" tabIndex={-1} aria-label="One more" disabled={off || (value !== undefined && props.max !== undefined && value >= Number(props.max))} onClick={(event) => { event.preventDefault(); step(1) }}><Plus size={15} aria-hidden="true" /></button>
  </span>
}

/** A password that can be looked at. */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [shown, setShown] = useState(false)
  return <span className="ui-affix" data-after="">
    {/* Visible text is never spell-checked (Edge and Chrome send it to a cloud service) or auto-capitalised. */}
    <input spellCheck={false} autoCapitalize="none" autoCorrect="off" {...props} type={shown ? 'text' : 'password'} className={`[&::-ms-reveal]:hidden ${className ?? ''}`} />
    <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} title={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} onClick={(event) => { event.preventDefault(); setShown(!shown) }}>{shown ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}</button>
  </span>
}
