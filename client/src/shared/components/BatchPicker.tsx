import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { BATCH_LIMIT, batchLine, pickerBatches } from '../../domain/batches'
import type { Batch } from '../../domain/types'
import { tw } from '../styles/classes'
import { Status } from '../ui/Status'
import type { DropdownOption } from './Dropdown'
import { OrderPick } from './OrderPick'

/** The order behind a batch: its number, how many machines and who it is for. */
export function batchNote(batch: Batch) {
  const line = batchLine(batch)
  return [`Order #${line.orderNo}`, `${line.count} ${line.count === 1 ? 'machine' : 'machines'}`, line.client].filter(Boolean).join(', ')
}
/** The number that leads a batch: its first serial, or the model before it has serials. */
export const batchCode = (batch: Batch) => batch.firstSerial ?? batchLine(batch).model

/**
 * The batch dropdown every page shares (the frame's header, Quality, Assembly): the button shows the selected
 * batch; the list shows the 10 newest batches, or the first matches of a search across every serial, model and
 * name, and ends with "View all batches". `pinned` keeps an option such as "All orders" on top; `badge` fills the
 * right-hand slot of each option (work waiting, free kits, search matches).
 */
export function BatchPicker({ batches, selected, onSelect, variant = 'top', pinned, badge, dim }: {
  batches: readonly Batch[]
  selected: string
  onSelect: (code: string) => void
  variant?: 'top' | 'bar'
  pinned?: { code: string; label: string; detail: string; badge?: ReactNode }
  badge?: (batch: Batch) => ReactNode
  dim?: (batch: Batch) => boolean
}) {
  const location = useLocation()
  const current = batches.find((batch) => batch.code === selected)
  const top = pinned && (selected === pinned.code || !current) ? pinned : undefined
  const back = `${location.pathname}${location.search}`
  const option = (batch: Batch): DropdownOption => ({
    value: batch.code, code: batchCode(batch), label: batch.name, note: batchNote(batch), dim: dim?.(batch),
    group: pinned ? 'Orders' : 'Recent orders',
    extra: badge?.(batch) ?? (batch.status !== 'Active' ? <Status signal={batch.status === 'On hold' ? 'hold' : 'done'}>{batch.status}</Status> : undefined),
  })
  const all: DropdownOption[] = pinned ? [{ value: pinned.code, label: pinned.label, note: pinned.detail, extra: pinned.badge }] : []
  const find = (text: string) => [
    ...all.filter((item) => item.label.toLowerCase().includes(text.toLowerCase())),
    ...pickerBatches(batches, text, selected).items.map((batch) => ({ ...option(batch), group: undefined })),
  ]
  const text = top ? top.label : current ? batchLine(current).text : 'No batch'
  return <OrderPick look={variant} says={`Batch: ${text}. Change batch`} title={variant === 'top' ? text : undefined}
    code={top ? top.label : current ? batchCode(current) : 'No batch'} name={top ? undefined : current?.name} line={top ? top.detail : current && batchNote(current)}
    label="Batches" placeholder="Search serial, model or name" value={selected} options={[...all, ...pickerBatches(batches, '', selected).items.map(option)]} find={find}
    foot={(query, close) => {
      const more = pickerBatches(batches, query, selected).more
      return <><span>{query ? more > 0 ? `${more} more matches` : '' : `${Math.min(BATCH_LIMIT, batches.length)} of ${batches.length} orders`}</span>
        <Link className={`${tw('button button-ghost')} ui-btn min-h-[30px]`} to={`/batches?back=${encodeURIComponent(back)}`} onClick={close}>View all batches</Link></>
    }} onSelect={onSelect} />
}
