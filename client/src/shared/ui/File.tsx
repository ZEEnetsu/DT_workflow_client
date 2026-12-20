import { useId, useRef, useState, type ReactNode } from 'react'
import { Upload, X } from 'lucide-react'
import { Button } from './Button'
import { FieldError } from './Field'
import { tw } from '../styles/classes'

/** What kind of file it is, at the start of its row. */
export function FileIcon({ type }: { type: string }) {
  return <span className="ui-file-icon" aria-hidden="true">{type}</span>
}

/**
 * One file to send: choose it or drop it on the row. The chosen file stands there by name and can be changed or
 * taken out. What is wrong with it, or what happens without it, stands below.
 */
export function FileField({ label, type, accept, file, hint = '1 MB max', optional, error, note, busy, slot, onPick, onClear }: {
  label: ReactNode
  /** Shown as the file's picture and used in the button names, e.g. PDF. */
  type: string
  accept: string
  file?: File
  hint?: ReactNode
  optional?: boolean
  error?: ReactNode
  note?: ReactNode
  busy?: boolean
  slot?: string
  onPick: (file: File) => void
  onClear: () => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return <div className="ui-field">
    <span id={`${id}-label`} className="ui-field-label">{label}{optional && <small>Optional</small>}</span>
    <div className="ui-file" data-slot={slot} data-over={over || undefined} data-bad={error ? '' : undefined}
      onDragOver={(event) => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); const dropped = event.dataTransfer.files[0]; if (dropped && !busy) onPick(dropped) }}>
      {file ? <FileIcon type={type} /> : <span className="ui-file-icon" data-empty aria-hidden="true"><Upload size={16} /></span>}
      <span className="ui-file-name">{file ? <b>{file.name}</b> : 'Drop the file here'}<small>{file ? `${Math.max(1, Math.round(file.size / 1024))} KB` : hint}</small></span>
      <Button kind={file ? 'quiet' : 'plain'} disabled={busy} aria-label={`${file ? 'Change' : 'Choose'} ${type} file`} aria-describedby={error ? `${id}-error` : note ? `${id}-note` : undefined} onClick={() => input.current?.click()}>{file ? 'Change' : 'Choose'}</Button>
      {file && <button type="button" className={tw('icon-button')} disabled={busy} aria-label={`Remove ${type} file`} onClick={onClear}><X size={16} aria-hidden="true" /></button>}
      <input ref={input} type="file" className="sr-only" tabIndex={-1} accept={accept} aria-labelledby={`${id}-label`} disabled={busy} onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) onPick(picked) }} />
    </div>
    <FieldError id={`${id}-error`}>{error}</FieldError>
    {!error && note && <p id={`${id}-note`} className="ui-field-hint">{note}</p>}
  </div>
}
