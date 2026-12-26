import { useState } from 'react'
import { dayLabel, istToday } from '../../domain/days'
import { dueDayIssue, reasonIssue } from '../../domain/input-rules'
import { orderRefOf } from '../../domain/model'
import { agreedDue, effectiveDue } from '../../domain/receiving'
import type { Part } from '../../domain/types'
import { reviseOrderDate } from '../../lib/workflow-api'
import { useDemo } from '../../state/store'
import { Button } from '../../shared/ui/Button'
import { DateInput } from '../../shared/ui/DateInput'
import { Field } from '../../shared/ui/Field'
import { Message } from '../../shared/ui/Message'
import { Figures } from '../../shared/ui/Details'
import { Window } from '../../shared/ui/Window'

/**
 * The due day of one of the part's earlier purchase orders (partial ordering): the live order's day is a sheet cell,
 * an earlier PO's is set here. The agreed day stays; a different day is the revised one, blank goes back to the agreed
 * day. A first revision needs no reason; changing one already recorded does, as on the sheet.
 */
export function OrderDateDialog({ row, onClose }: { row: Part; onClose: () => void }) {
  const { refresh, notify } = useDemo()
  const flow = row.ppc.vendor!
  const agreed = agreedDue(flow)
  const [day, setDay] = useState(effectiveDue(flow) ?? '')
  const [reason, setReason] = useState('')
  const [attempted, setAttempted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const today = istToday()
  const revised = day && day !== agreed ? day : ''
  const unchanged = revised === (flow.revisedDate ?? '')
  const dayProblem = !day ? undefined
    : dueDayIssue(day, 'Due date') ?? (flow.orderDate && day < flow.orderDate ? `Choose a day on or after the order date (${dayLabel(flow.orderDate)}).` : undefined)
  const needsReason = !!flow.revisedDate && !unchanged
  const reasonProblem = needsReason ? reasonIssue(reason) : undefined
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); setAttempted(true); setError('')
    if (dayProblem || reasonProblem) return
    if (unchanged) { onClose(); return }
    setBusy(true)
    try {
      await reviseOrderDate(row.id, row.revision ?? 0, orderRefOf(flow), revised, reason.trim())
      await refresh()
      notify('success', revised ? `Due date of ${flow.poNumber ?? 'the order'} set to ${dayLabel(revised)}.` : `${flow.poNumber ?? 'The order'} is due on the agreed day again.`)
      onClose()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not change the due date.') }
    finally { setBusy(false) }
  }
  return <Window id="order-date" size="s" title="Revise due date" line={`${row.partNo} · ${row.partName} · ${flow.poNumber ?? 'Purchase order'}`} busy={busy} onClose={onClose} onSubmit={(event) => void save(event)}
    actions={<>
      <Button disabled={busy} onClick={onClose}>Cancel</Button>
      <Button type="submit" kind="main" busy={busy} busyLabel="Saving…">Save date</Button>
    </>}>
    <Figures label="This purchase order" items={[['Ordered', flow.orderQty ?? row.quantity * (row.units ?? 1)], ['Agreed day', agreed ? dayLabel(agreed) : '—']]} />
    <Field label="Due date" hint={agreed ? (revised ? `Agreed with the vendor for ${dayLabel(agreed)}. Clear the date to go back to it.` : 'The day agreed with the vendor.') : 'No day was agreed with the vendor.'} error={(attempted || !!day) && dayProblem}>
      <DateInput id="order-date-day" min={flow.orderDate && flow.orderDate > today ? flow.orderDate : today} value={day} onChange={(event) => { setDay(event.target.value); setError('') }} />
    </Field>
    {needsReason && <Field label="Reason for the change" hint="The vendor’s word, or why the day moved." error={attempted && reasonProblem}>
      <textarea id="order-date-reason" className="min-h-20" value={reason} onChange={(event) => setReason(event.target.value)} />
    </Field>}
    {error && <Message>{error}</Message>}
  </Window>
}
