import { useEffect, useRef, type RefObject } from 'react'

/** Form controls inside dialogs. */
export const fieldClass = 'w-full min-h-9 rounded-lg border border-transparent bg-fill px-2.5 py-1.5 text-body text-ink outline-none transition-[background-color,border-color] placeholder:text-muted hover:bg-fill-2 focus:border-accent-ink focus:bg-surface focus:shadow-[var(--ring)] aria-invalid:border-problem-solid disabled:cursor-not-allowed disabled:bg-transparent disabled:text-muted max-[640px]:min-h-11 max-[640px]:text-head'
/** A modal in the middle, at the bottom edge on phones; callers add their max width. */
export const dialogClass = 'fixed inset-0 m-auto max-h-[calc(100dvh-48px)] w-[calc(100%-2rem)] overflow-auto overscroll-contain rounded-2xl border-0 bg-surface p-5 text-ink shadow-[var(--float)] backdrop:bg-[var(--scrim)] focus:outline-none md:px-6 motion-safe:animate-rise max-[640px]:mb-0 max-[640px]:max-h-[92dvh] max-[640px]:w-full max-[640px]:!max-w-none max-[640px]:rounded-b-none max-[640px]:p-4'

/**
 * Opens a native modal dialog on mount; Escape closes it unless work is in progress.
 * `initialFocus` gets the focus once the dialog is open (React's autoFocus runs while it is still closed).
 */
export function useModal(onClose: () => void, busy: boolean, initialFocus?: RefObject<HTMLElement | null>) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current, opener = document.activeElement
    if (element && !element.open) element.showModal()
    initialFocus?.current?.focus()
    // Closed while its page is in a background tab: an open modal would block the page in front.
    return () => {
      element?.close?.()
      // Back to the button that opened it, unless the focus already has a new place.
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return { ref: dialog, onCancel: (event: React.SyntheticEvent) => { event.preventDefault(); if (!busy) onClose() } }
}
