import { useEffect, useRef } from 'react'

/** Form controls inside dialogs. */
export const fieldClass = 'w-full rounded-xl bg-input px-3 py-2.5 text-sm text-ink outline outline-1 outline-line focus:outline-accent'
/** A centred modal; callers add their max width. */
export const dialogClass = 'fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] overflow-auto rounded-2xl bg-surface p-5 text-ink shadow-xl backdrop:bg-black/55 md:p-6'

/** Opens a native modal dialog on mount; Escape closes it unless work is in progress. */
export function useModal(onClose: () => void, busy: boolean) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return { ref: dialog, onCancel: (event: React.SyntheticEvent) => { event.preventDefault(); if (!busy) onClose() } }
}
