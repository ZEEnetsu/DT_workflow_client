import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Drawer } from '../components/Drawer'
import { usePageFrame } from '../frame/page-frame'
import { tw } from '../styles/classes'

/** Details stand beside the page here, so a press on another row can change them. Otherwise they cover the page. */
export const useDetailsBeside = () => !!usePageFrame()?.roomForSide

/**
 * A button in the header opens these details, and closes them again. Without `show` there is nothing to open now.
 */
export function useSideButton(what: string, show?: () => void) {
  const offer = usePageFrame()?.offerSide
  const latest = useRef(show)
  latest.current = show
  const can = !!show
  useEffect(() => can ? offer?.(what, () => latest.current?.()) : undefined, [offer, what, can])
}

/** The head of details: what it is, one quiet line, and close. */
export function PanelHead({ title, line, closeLabel, onClose }: { title: string; line?: ReactNode; closeLabel: string; onClose: () => void }) {
  return <header className="pn-head">
    <div className="min-w-0 flex-1"><h2 title={title}>{title}</h2>{line && <p>{line}</p>}</div>
    <button type="button" className={tw('page-menu')} aria-label={closeLabel} title="Close (Esc)" onClick={onClose}><X size={18} aria-hidden="true" /></button>
  </header>
}

/** Details of one thing: on the right beside the page where there is room, else a drawer over the page. */
export function SidePanel({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const frame = usePageFrame()
  // A server render (the screen tests) has no place beside the page either.
  if (!frame?.roomForSide || typeof document === 'undefined') return <Drawer label={label} onClose={onClose} className="!w-[min(480px,100vw)]">{children}</Drawer>
  return <Beside label={label} onClose={onClose}>{children}</Beside>
}

/** Details or a form about one thing, over the page: the same head, a body that scrolls, and a foot for the buttons. */
export function DetailsDrawer({ label, title, line, closeLabel, foot, className, onClose, children }: {
  label: string; title: string; line?: ReactNode; closeLabel: string; foot?: ReactNode; className?: string; onClose: () => void
  /** Windows and viewers opened from it go outside its body: pass them beside it. */
  children: ReactNode
}) {
  return <Drawer label={label} onClose={onClose} className={className}><div className="pn">
    <PanelHead title={title} line={line} closeLabel={closeLabel} onClose={onClose} />
    <div className="pn-body">{children}</div>
    {foot && <footer className="pn-foot">{foot}</footer>}
  </div></Drawer>
}

function Beside({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const { sideSlot, openSide } = usePageFrame()!
  const id = useId()
  const body = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => openSide(id, label, () => close.current()), [openSide, id, label])
  if (!sideSlot) return null
  // Not modal: the sheet stays usable, so focus stays where it is. Escape closes it from inside.
  return createPortal(<div ref={body} className="ui-side" onKeyDown={(event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || body.current?.querySelector('dialog[open]')) return
    event.preventDefault()
    onClose()
  }}>{children}</div>, sideSlot)
}
