import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePageFrame } from '../frame/page-frame'
import { tw } from '../styles/classes'

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** True while another modal (a drawing or photo viewer, or a dialog opened from the drawer) sits above this one. */
const covered = (panel: HTMLElement) => {
  if (panel.querySelector('dialog[open]')) return true
  const modals = [...document.querySelectorAll('[aria-modal="true"]')]
  return modals.length > 0 && modals.at(-1) !== panel
}

/**
 * A side panel over the page, from the right (full width below 768 px). Focus moves in and stays in
 * while it is open, Escape or the backdrop closes it, and focus returns to the opener afterwards.
 */
export function Drawer({ label, onClose, children, className = '' }: { label: string; onClose: () => void; children: ReactNode; className?: string }) {
  const panel = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    ;(panel.current?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.current)?.focus()
    // On the document, so Escape and Tab still work when focus has slipped out to the page.
    const onKey = (event: KeyboardEvent) => {
      const root = panel.current
      if (!root || covered(root)) return
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return }
      if (event.key !== 'Tab') return
      const controls = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
      const first = controls[0], last = controls.at(-1)
      if (!first || !last) { event.preventDefault(); root.focus(); return }
      if (!root.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first).focus() }
      else if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; opener?.focus() }
  }, [])

  // A page in a background tab keeps its drawer with what was typed in it, out of sight.
  const hidden = usePageFrame()?.visible === false
  const content = <>
    <div hidden={hidden} className={tw('drawer-backdrop')} role="presentation" onClick={() => close.current()} />
    <div ref={panel} hidden={hidden} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`${tw('drawer-panel')} ${className}`}>
      {children}
    </div>
  </>
  // A server render (the screen tests) has no document to portal into: the drawer renders in place.
  return typeof document === 'undefined' ? content : createPortal(content, document.body)
}
