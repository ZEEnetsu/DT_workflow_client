import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { I } from '../../shared/ui/icons'
import { Mark, type Signal } from '../../shared/ui/Status'
import { hm, type MachineState, type RailMachine, type railOf } from './machine-sheet'

const STATE_WORD: Record<MachineState, string> = { running: 'running', over: 'running over its estimate', paused: 'on hold', ready: 'ready for its next job', idle: 'idle', blocked: 'not available' }
/** A machine's state as the page head says it, with the shape of its signal. */
export const MACHINE_STATE: Record<MachineState, { word: string; signal: Signal }> = {
  running: { word: 'Running', signal: 'active' }, over: { word: 'Running over its estimate', signal: 'problem' }, paused: { word: 'On hold', signal: 'hold' },
  ready: { word: 'Ready for its next job', signal: 'idle' }, idle: { word: 'Idle', signal: 'idle' }, blocked: { word: 'Not available', signal: 'problem' },
}
/** Room kept clear of the edge fade when a machine is scrolled into view. */
const EDGE = 56
const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

function Pill({ machine, selected, max, onChoose }: { machine: RailMachine; selected: boolean; max: number; onChoose: (id: string) => void }) {
  return <button type="button" data-machine={machine.id} className={`mp-mc st-${machine.state}`} aria-current={selected ? 'page' : undefined}
    aria-label={`${machine.code}: ${STATE_WORD[machine.state]}, ${machine.count} ${machine.count === 1 ? 'operation' : 'operations'}, ${hm(machine.loadMinutes)} hours of work: OP1 ${hm(machine.op1Minutes)}, OP2–OP10 ${hm(machine.restMinutes)}`}
    title={`${machine.code} · OP1 ${hm(machine.op1Minutes)} hr · OP2–OP10 ${hm(machine.restMinutes)} hr`} onClick={() => onChoose(machine.id)}>
    <span className="mp-mn"><Mark signal={MACHINE_STATE[machine.state].signal} /><b className="mp-mid">{machine.code}</b><span className="mp-mcnt num">{machine.count}</span></span>
    <span className="mp-ml"><span className="mp-mload" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, machine.loadMinutes / max).toFixed(3)})` } as CSSProperties} /></span>
    <span className="mp-mhr num">{hm(machine.loadMinutes)} hr</span></span>
  </button>
}

/**
 * Every physical machine at a glance, grouped by type, as a band of its own. The band scrolls sideways without a
 * scrollbar: a fade and an arrow button show on each side that has more machines.
 */
export function MachineRail({ rail, selected, onChoose }: { rail: ReturnType<typeof railOf>; selected?: string; onChoose: (id: string) => void }) {
  const scroller = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), indicator = useRef<HTMLElement>(null)
  const [more, setMore] = useState({ left: false, right: false })
  const all = [...rail.groups.flatMap((group) => group.machines), ...(rail.pool ? [rail.pool] : []), ...(rail.needs ? [rail.needs] : [])]
  const max = Math.max(1, ...all.map((machine) => machine.loadMinutes))
  const measure = useCallback(() => {
    const band = scroller.current
    if (!band) return
    const left = band.scrollLeft > 2, right = band.scrollLeft + band.clientWidth < band.scrollWidth - 2
    setMore((current) => current.left === left && current.right === right ? current : { left, right })
  }, [])
  useEffect(() => {
    const band = scroller.current
    if (!band) return
    measure()
    band.addEventListener('scroll', measure, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(band)
    if (inner.current) observer?.observe(inner.current)
    return () => { band.removeEventListener('scroll', measure); observer?.disconnect() }
  }, [measure])
  useLayoutEffect(() => {
    const pill = inner.current?.querySelector<HTMLElement>(`[data-machine="${selected}"]`), mark = indicator.current, band = scroller.current
    if (!mark) return
    if (!pill) { mark.style.width = '0px'; return }
    mark.style.width = `${pill.offsetWidth}px`
    mark.style.height = `${pill.offsetHeight}px`
    mark.style.transform = `translate(${pill.offsetLeft}px, ${pill.offsetTop}px)`
    // Bring the chosen machine into view along the band only; the page itself does not move.
    if (band && inner.current) {
      const start = inner.current.offsetLeft + pill.offsetLeft, end = start + pill.offsetWidth
      const target = start - EDGE < band.scrollLeft ? start - EDGE : end + EDGE > band.scrollLeft + band.clientWidth ? end + EDGE - band.clientWidth : undefined
      if (target !== undefined) band.scrollTo?.({ left: Math.max(0, target), behavior: reducedMotion() ? 'auto' : 'smooth' })
    }
    measure()
  }, [selected, all.length, measure])
  const page = (direction: -1 | 1) => scroller.current?.scrollBy?.({ left: direction * scroller.current.clientWidth * .8, behavior: reducedMotion() ? 'auto' : 'smooth' })
  return <nav className="mp mp-band" aria-label="Machines" data-more-left={more.left ? '' : undefined} data-more-right={more.right ? '' : undefined}>
    <div ref={scroller} className="mp-rail">
      <div ref={inner} className="mp-rail-in">
        <i ref={indicator} className="mp-rail-ind" aria-hidden="true" />
        {rail.groups.map((group) => <div key={group.type} className="mp-rg" role="group" aria-label={group.type}>
          <span className="mp-rg-l" aria-hidden="true">{group.type}</span>
          <div className="mp-rg-p">{group.machines.map((machine) => <Pill key={machine.id} machine={machine} selected={machine.id === selected} max={max} onChoose={onChoose} />)}</div>
        </div>)}
        {rail.pool && <div className="mp-rg" role="group" aria-label="Quick jobs with no machine">
          <span className="mp-rg-l" aria-hidden="true">Quick · no machine</span>
          <div className="mp-rg-p"><Pill machine={rail.pool} selected={rail.pool.id === selected} max={max} onChoose={onChoose} /></div>
        </div>}
        {rail.needs && <div className="mp-rg" role="group" aria-label="Needs machine">
          <span className="mp-rg-l" aria-hidden="true">Needs machine</span>
          <div className="mp-rg-p"><Pill machine={rail.needs} selected={rail.needs.id === selected} max={max} onChoose={onChoose} /></div>
        </div>}
      </div>
    </div>
    {more.left && <button type="button" className="mp-band-arrow l" aria-label="Show earlier machines" onClick={() => page(-1)}><I.left size={17} aria-hidden="true" /></button>}
    {more.right && <button type="button" className="mp-band-arrow r" aria-label="Show more machines" onClick={() => page(1)}><I.right size={17} aria-hidden="true" /></button>}
  </nav>
}
