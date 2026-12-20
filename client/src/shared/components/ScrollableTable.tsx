import { tw } from '../styles/classes'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * How far the column titles move down so they sit just under the top of the page scroller:
 * zero until the table reaches the top, then following it, never past the table's last row.
 */
export function followOffset(scrollerTop: number, tableTop: number, tableHeight: number, headHeight: number) {
  return Math.max(0, Math.min(scrollerTop - tableTop, tableHeight - headHeight))
}

export function ScrollableTable({ children }: { children: React.ReactNode }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [hasOverflow, setHasOverflow] = useState(false)
  // Pinned columns show their edge only while other columns slide under them.
  const [scrolled, setScrolled] = useState(false)
  const [atEnd, setAtEnd] = useState(true)
  const updateOverflow = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    setHasOverflow(element.scrollWidth > element.clientWidth + 1)
    setScrolled(element.scrollLeft > 0)
    setAtEnd(element.scrollLeft + element.clientWidth >= element.scrollWidth - 8)
    element.parentElement?.style.setProperty('--bar-x', `${element.offsetWidth - element.clientWidth}px`)
    element.parentElement?.style.setProperty('--bar-y', `${element.offsetHeight - element.clientHeight}px`)
  }, [])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    updateOverflow()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateOverflow)
    observer?.observe(element)
    if (element.firstElementChild) observer?.observe(element.firstElementChild)
    window.addEventListener('resize', updateOverflow)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updateOverflow)
    }
  }, [children, updateOverflow])

  // The table scrolls sideways in its own box, so CSS sticky cannot follow the page vertically.
  // The column titles are moved down instead while the page scrolls past the table.
  useLayoutEffect(() => {
    const scroller = scrollRef.current?.closest('main')
    const table = scrollRef.current?.querySelector('table')
    const head = table?.querySelector('thead')
    if (!scroller || !table || !head) return
    let frame = 0
    const place = () => {
      frame = 0
      // Rounded down so the titles overlap, rather than leave, a sub-pixel sliver of rows at the top.
      const box = scrollRef.current
      const y = box && box.scrollHeight > box.clientHeight + 1 ? 0 : Math.floor(followOffset(scroller.getBoundingClientRect().top, table.getBoundingClientRect().top, table.offsetHeight, head.offsetHeight))
      head.style.transform = y ? `translateY(${y}px)` : ''
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place) }
    place()
    scroller.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(table)
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      observer?.disconnect()
      head.style.transform = ''
    }
  }, [children])

  return <div className={tw('table-window')} data-overflow={hasOverflow ? 'true' : 'false'} data-scrolled={scrolled ? 'true' : 'false'} data-end={atEnd ? 'true' : 'false'}>
    <div ref={scrollRef} className={tw("table-scroll")} onScroll={updateOverflow}>{children}</div>
  </div>
}
