import { tw } from '../styles/classes'
import { useCallback, useEffect, useRef, useState } from 'react'

export function ScrollableTable({ children }: { children: React.ReactNode }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [hasOverflow, setHasOverflow] = useState(false)
  const updateOverflow = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    setHasOverflow(element.scrollWidth > element.clientWidth + 1)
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

  return <div className={tw('table-window')} data-overflow={hasOverflow ? 'true' : 'false'}>
    <div ref={scrollRef} className={tw("table-scroll")}>{children}</div>
  </div>
}
