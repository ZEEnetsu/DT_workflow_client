import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, Maximize, Minus, Plus, RotateCw, X, type LucideIcon } from 'lucide-react'
import { useModal } from '../components/Dialog'
import { tw } from '../styles/classes'

const ZOOM = [1, 1.25, 1.5, 2, 3, 4]
const START = { zoom: 0, turns: 0, x: 0, y: 0 }
const stop = (event: SyntheticEvent) => event.stopPropagation()

function Tool({ name, icon: Icon, onClick, off }: { name: string; icon: LucideIcon; onClick: () => void; off?: boolean }) {
  return <button type="button" className={tw('icon-button')} aria-label={name} title={name} disabled={off} onClick={onClick}><Icon size={17} aria-hidden="true" /></button>
}

/**
 * The one place to look at a file: its name and what it is, the tools, then the file. A picture can be made larger,
 * moved and turned: mouse wheel, drag, double-click, or the keys + − 0 R and the arrows. Download is there only when
 * the caller gives an address, so people who may only look never get one.
 */
export function Viewer({ label, name, line, closeLabel = 'Close file preview', download, pages, picture, busy = false, onClose, children }: {
  /** Its name for screen readers, when the file name is not enough. */
  label?: string
  name: string
  line?: ReactNode
  closeLabel?: string
  download?: string
  pages?: { now: number; count: number; go: (page: number) => void }
  picture?: { src: string; alt: string; onLoad?: () => void; onError?: () => void }
  busy?: boolean
  onClose: () => void
  /** Anything that is not a picture: a PDF, a text, a message. */
  children?: ReactNode
}) {
  const close = useRef<HTMLButtonElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const grab = useRef<{ x: number; y: number } | null>(null)
  const [view, setView] = useState(START)
  const modal = useModal(onClose, false, close)
  const scale = ZOOM[view.zoom], moved = view.zoom > 0 || view.turns % 4 > 0

  useEffect(() => setView(START), [pages?.now])
  const within = (next: typeof view) => {
    const box = pane.current, far = (ZOOM[next.zoom] - 1) / 2
    const x = (box?.clientWidth ?? 0) * far, y = (box?.clientHeight ?? 0) * far
    return { ...next, x: Math.max(-x, Math.min(x, next.x)), y: Math.max(-y, Math.min(y, next.y)) }
  }
  const zoom = (by: number) => setView((now) => within({ ...now, zoom: Math.max(0, Math.min(ZOOM.length - 1, now.zoom + by)) }))
  const move = (x: number, y: number) => setView((now) => within({ ...now, x: now.x + x, y: now.y + y }))
  const turn = () => setView((now) => ({ ...START, zoom: now.zoom, turns: now.turns + 1 }))
  const go = (by: number) => { if (pages && !busy && pages.now + by >= 1 && pages.now + by <= pages.count) pages.go(pages.now + by) }

  // React's own wheel listener can't stop the page behind from scrolling.
  const shown = !!picture
  useEffect(() => {
    const node = pane.current
    if (!node || !shown) return
    const onWheel = (event: WheelEvent) => { event.preventDefault(); zoom(event.deltaY < 0 ? 1 : -1) }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [shown])

  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation()
    if (!picture || event.ctrlKey || event.metaKey || event.altKey) return
    const step = 60
    const keys: Record<string, () => void> = {
      '+': () => zoom(1), '=': () => zoom(1), '-': () => zoom(-1), '0': () => setView(START), r: turn, R: turn, PageDown: () => go(1), PageUp: () => go(-1),
      ArrowLeft: () => view.zoom ? move(step, 0) : go(-1), ArrowRight: () => view.zoom ? move(-step, 0) : go(1), ArrowUp: () => move(0, step), ArrowDown: () => move(0, -step),
    }
    if (!keys[event.key]) return
    event.preventDefault()
    keys[event.key]()
  }
  const drag = {
    onPointerDown: (event: PointerEvent) => { if (event.button || !view.zoom) return; grab.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture?.(event.pointerId) },
    onPointerMove: (event: PointerEvent) => { const from = grab.current; if (!from) return; move(event.clientX - from.x, event.clientY - from.y); grab.current = { x: event.clientX, y: event.clientY } },
    onPointerUp: () => { grab.current = null },
    onPointerCancel: () => { grab.current = null },
    onDoubleClick: () => setView((now) => now.zoom ? START : { ...now, zoom: 3 }),
  }

  return createPortal(<dialog {...modal} onCancel={(event) => { event.stopPropagation(); modal.onCancel(event) }} className="ui-viewer" role="dialog" aria-modal="true" aria-label={label ?? name}
    onKeyDown={onKeyDown} onMouseDown={stop} onDoubleClick={stop} onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }}>
    <header className="ui-viewer-bar">
      <div><h2 title={name}>{name}</h2>{line && <p>{line}</p>}</div>
      {pages && <span className="ui-viewer-tools" role="group" aria-label="Pages">
        <Tool name="Previous page" icon={ChevronLeft} off={busy || pages.now <= 1} onClick={() => go(-1)} />
        <output>{pages.count ? `Page ${pages.now} of ${pages.count}` : 'Loading…'}</output>
        <Tool name="Next page" icon={ChevronRight} off={busy || pages.now >= pages.count} onClick={() => go(1)} />
      </span>}
      {(picture || pages) && <span className="ui-viewer-tools" role="group" aria-label="Size">
        <Tool name="Zoom out" icon={Minus} off={!picture || view.zoom === 0} onClick={() => zoom(-1)} />
        <output>{view.zoom ? `${scale * 100}%` : 'Fit'}</output>
        <Tool name="Zoom in" icon={Plus} off={!picture || view.zoom === ZOOM.length - 1} onClick={() => zoom(1)} />
        <Tool name="Fit to window" icon={Maximize} off={!picture || !moved} onClick={() => setView(START)} />
        <Tool name="Turn" icon={RotateCw} off={!picture} onClick={turn} />
      </span>}
      {download && <a className={tw('button button-secondary')} href={download} download={name}><Download size={15} aria-hidden="true" />Download</a>}
      <button ref={close} type="button" className={tw('icon-button')} aria-label={closeLabel} title={closeLabel} onClick={onClose}><X size={18} aria-hidden="true" /></button>
    </header>
    <div ref={pane} className="ui-viewer-pane" aria-busy={busy} data-zoomed={view.zoom ? '' : undefined} {...(picture ? drag : {})}>
      {picture ? <img src={picture.src} alt={picture.alt} draggable={false} onLoad={picture.onLoad} onError={picture.onError} data-turned={view.turns % 2 ? '' : undefined}
        style={{ transform: `translate(${view.x}px, ${view.y}px) rotate(${view.turns * 90}deg) scale(${scale})` }} /> : children}
    </div>
  </dialog>, document.body)
}
