import { useEffect, useRef, type KeyboardEvent } from 'react'
import type { Signal } from './Status'

export interface CountTab<T extends string> {
  key: T
  label: string
  count?: number
  /** Colours the number, only while someone must act on it. */
  signal?: Signal
}

/** Views of one list, each with its number. A press filters the list. */
export function CountTabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: readonly CountTab<T>[]; value: T; onChange: (tab: T) => void }) {
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [value])
  const onKeyDown = (event: KeyboardEvent) => {
    const at = tabs.findIndex((tab) => tab.key === value)
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const tab = tabs[(next + tabs.length) % tabs.length]
    onChange(tab.key)
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[tabs.indexOf(tab)]?.focus()
  }
  return <div ref={list} className="ui-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
    {tabs.map((tab) => <button key={tab.key} type="button" role="tab" aria-selected={tab.key === value} tabIndex={tab.key === value ? 0 : -1} onClick={() => onChange(tab.key)}>
      {tab.label}{tab.count !== undefined && <b data-s={tab.count ? tab.signal : undefined}>{tab.count}</b>}
    </button>)}
  </div>
}
