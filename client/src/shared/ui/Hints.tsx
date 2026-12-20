import { useEffect, useRef } from 'react'

const WAIT = 350

/**
 * Shows every `title` of the app as our own hint, on hover and on keyboard focus. The title itself steps aside while
 * the mouse is on it, so the browser doesn't show its own. Rendered once, by the app.
 */
export function Hints() {
  const layer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = layer.current!
    if (!('showPopover' in box)) return
    let from: HTMLElement | null = null, kept = '', timer = 0
    const hide = () => {
      window.clearTimeout(timer)
      if (from && kept && !from.title) from.title = kept
      from = null; kept = ''
      if (box.matches(':popover-open')) box.hidePopover()
    }
    const show = (target: HTMLElement, text: string) => {
      box.textContent = text
      box.showPopover()
      const at = target.getBoundingClientRect(), width = box.offsetWidth, height = box.offsetHeight
      box.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - width / 2, document.documentElement.clientWidth - width - 8))}px`
      box.style.top = `${at.top - height - 7 < 4 ? at.bottom + 7 : at.top - height - 7}px`
    }
    const over = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      const target = (event.target as Element).closest?.<HTMLElement>('[title]')
      if (from && from.contains(event.target as Node)) return
      hide()
      if (!target?.title || target instanceof HTMLIFrameElement) return
      from = target; kept = target.title
      target.title = ''
      timer = window.setTimeout(() => { if (target.isConnected && target.getAttribute('aria-expanded') !== 'true') show(target, kept) }, WAIT)
    }
    const focus = (event: FocusEvent) => {
      const target = event.target as HTMLElement
      hide()
      if (target.title && target.matches(':focus-visible') && target.matches('button, a')) { from = target; kept = ''; show(target, target.title) }
    }
    const away = () => hide()
    document.addEventListener('pointerover', over)
    document.addEventListener('focusin', focus)
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('keydown', away, true)
    window.addEventListener('scroll', away, true)
    return () => {
      hide()
      document.removeEventListener('pointerover', over); document.removeEventListener('focusin', focus)
      document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', away, true); window.removeEventListener('scroll', away, true)
    }
  }, [])
  // The words are already the control's own title, so screen readers don't need them twice.
  return <div ref={layer} popover="manual" className="ui-hint" aria-hidden="true" />
}
