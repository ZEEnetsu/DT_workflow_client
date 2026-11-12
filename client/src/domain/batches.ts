import { modelCodeOf, orderLabel, parseOrderKey } from './orders'
import type { Batch } from './types'

/** How many batches a picker lists before "View all batches". */
export const BATCH_LIMIT = 10

type Sortable = Pick<Batch, 'code' | 'since' | 'modelCode' | 'orderNo'>
const modelOf = (batch: Sortable) => batch.modelCode ?? modelCodeOf(batch.code)
const orderNoOf = (batch: Sortable) => batch.orderNo ?? parseOrderKey(batch.code).orderNo

/** Newest first: by `since`, then model code, then order number, all descending. Batches without a date go last. Mirrors the server. */
export function compareBatches(a: Sortable, b: Sortable) {
  if (a.since !== b.since) {
    if (!a.since) return 1
    if (!b.since) return -1
    return a.since < b.since ? 1 : -1
  }
  return modelOf(b).localeCompare(modelOf(a)) || orderNoOf(b) - orderNoOf(a)
}

export const latestBatches = (all: readonly Batch[], limit = BATCH_LIMIT) => [...all].sort(compareBatches).slice(0, limit)

/** The parts of a batch's one line: `3-BPM5069 │ 5069 │ Bearing Press Machine ×3`, and who it is for. */
export function batchLine(batch: Batch) {
  const model = modelOf(batch)
  const count = batch.machineCount ?? batch.serialNames?.length ?? 1
  const serial = batch.firstSerial ?? orderLabel(batch.code)
  const client = batch.internal ? 'Internal' : batch.company ?? ''
  return { serial, model, name: batch.name, count, client, orderNo: orderNoOf(batch), text: `${serial} │ ${model} │ ${batch.name} ×${count}` }
}

/** A batch as a downloaded sheet names it: its first serial (1-BPM5069), or "5069 #2" before it has serials. */
export function batchFileLabel(batches: readonly Pick<Batch, 'code' | 'firstSerial'>[], code: string) {
  return batches.find((batch) => batch.code === code)?.firstSerial ?? orderLabel(code).replace(' · ', ' ')
}

/** Search matches any serial of the batch (not just the first), the model, the name, the order and the client. */
export function matchesBatch(batch: Batch, query: string) {
  const text = query.trim().toLowerCase()
  if (!text) return true
  const line = batchLine(batch)
  return [batch.code, orderLabel(batch.code), line.model, batch.name, ...(batch.serialNames ?? [line.serial]), batch.company ?? '', batch.internal ? 'internal' : '']
    .some((value) => value.toLowerCase().includes(text))
}

/**
 * What a picker lists: without a search the latest batches (plus the selected one when it is older); with a
 * search the first matches across every batch, and how many more there are.
 */
export function pickerBatches(all: readonly Batch[], query: string, selected?: string): { items: Batch[]; more: number } {
  const sorted = [...all].sort(compareBatches)
  if (query.trim()) {
    const found = sorted.filter((batch) => matchesBatch(batch, query))
    return { items: found.slice(0, BATCH_LIMIT), more: Math.max(0, found.length - BATCH_LIMIT) }
  }
  const items = sorted.slice(0, BATCH_LIMIT)
  const pinned = sorted.find((batch) => batch.code === selected)
  return { items: pinned && !items.includes(pinned) ? [...items, pinned] : items, more: 0 }
}
