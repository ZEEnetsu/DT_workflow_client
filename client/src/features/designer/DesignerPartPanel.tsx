import { useState } from 'react'
import { I } from '../../shared/ui/icons'
import type { Part } from '../../domain/types'
import { orderLabel } from '../../domain/orders'
import { useDemo } from '../../state/store'
import { withdrawRevision } from '../../lib/revisions-api'
import { AttachmentButton, PriorityBadge, shortDate } from '../../shared/components/ui'
import { PartHistory, partHistoryEntries } from '../../shared/components/HistoryChange'
import { DrawingVersions, REVISION_STAGE_TONE } from '../../shared/components/Revision'
import { CountTabs } from '../../shared/ui/CountTabs'
import { Facts } from '../../shared/ui/Details'
import { Button } from '../../shared/ui/Button'
import { FieldError } from '../../shared/ui/Field'
import { PanelHead, SidePanel } from '../../shared/ui/SidePanel'
import { Nil, Note, Status, Tag, TONE_SIGNAL, type Signal } from '../../shared/ui/Status'

type PanelTab = 'now' | 'drawings' | 'history'

/** Where the part's drawing stands, in one word. */
function drawingState(part: Part): { label: string; signal: Signal } {
  if (part.pendingRevision) return { label: `Rev ${part.pendingRevision.rev} at Director`, signal: 'hold' }
  if (!part.drawing) return { label: 'Needs drawing', signal: 'todo' }
  if (part.drawingLock) return { label: 'Drawing locked', signal: 'active' }
  return { label: 'Drawing attached', signal: 'done' }
}

/**
 * One part's details for the Designer: its data, its drawing and the orders using it, and everything that goes to the
 * Director: a revision request, withdrawing it, and taking the part out of an order.
 */
export function DesignerPartPanel({ part, unsaved, onClose, onDelete, onRevise }: {
  part: Part
  /** The sheet has changes that are not saved: the part can't leave an order now. */
  unsaved: boolean
  onClose: () => void
  onDelete: () => void
  onRevise: () => void
}) {
  const { state } = useDemo()
  const [picked, setTab] = useState<PanelTab>('now')
  const earlier = part.revisions ?? []
  const tabs = [
    { key: 'now' as const, label: 'Overview' },
    ...(earlier.length ? [{ key: 'drawings' as const, label: 'Earlier drawings', count: earlier.length }] : []),
    { key: 'history' as const, label: 'History', count: partHistoryEntries(state, part).length },
  ]
  const tab = tabs.some((item) => item.key === picked) ? picked : 'now'
  const status = drawingState(part)
  const canRevise = !!part.drawing && !!part.drawingLock && !part.pendingRevision

  return <SidePanel label={`Part ${part.partNo} details`} onClose={onClose}>
    <div className="pn" data-row-editor>
      <PanelHead title={part.partName} line={`${part.partNo}, ${part.assemblyName}`} closeLabel="Close part details" onClose={onClose} />
      <CountTabs<PanelTab> label="Part details" tabs={tabs} value={tab} onChange={setTab} />
      <div className="pn-body" role="tabpanel" aria-label={tabs.find((item) => item.key === tab)!.label}>
        {tab === 'drawings' && <DrawingVersions versions={earlier} bare />}
        {tab === 'history' && <PartHistory state={state} part={part} bare />}
        {tab === 'now' && <>
          <section className="pn-sec" aria-label="Part">
            <div className="pn-facts"><Status signal={status.signal}>{status.label}</Status></div>
            <Facts items={[
              ['Priority', <PriorityBadge priority={part.priority} />],
              ['Qty / machine', part.quantity],
              ['Material', part.material || <Nil />],
              ['Hardening', part.hardening || <Nil />],
              ['Surface treatment', part.surfaceTreatment || <Nil />],
              ['Drawn by', part.drawnBy || <Nil />],
            ]} />
            {part.dataLockReason && <Note signal="hold">{part.dataLockReason}</Note>}
          </section>
          {part.pendingRevision && <PendingRequest part={part} />}
          <Drawing part={part} />
        </>}
      </div>
      <footer className="pn-foot">
        <span className="dz-foot-start">
          <Button kind="reject" icon={I.trash} disabled={unsaved} aria-describedby={unsaved ? 'dz-delete-why' : undefined} onClick={onDelete}>Delete from an order…</Button>
          {unsaved && <small id="dz-delete-why">Save or discard sheet changes first</small>}
        </span>
        {part.drawing && <AttachmentButton attachment={part.drawing} label="Drawing" look="button" />}
        {canRevise && <Button kind="main" icon={I.turn} onClick={onRevise}>Request revision</Button>}
      </footer>
    </div>
  </SidePanel>
}

/** The drawing: its files, why it is locked, and the orders that use it. */
function Drawing({ part }: { part: Part }) {
  if (!part.drawing) return <Note signal="todo">No drawing yet. Upload the PDF in the Drawing PDF cell and save: PPC sees the part from then on.</Note>
  const files = [part.drawing, part.step, part.dxf]
  return <section className="pn-sec" aria-label="Drawing">
    <h3>Drawing{!!part.drawing.rev && <Tag>Rev {part.drawing.rev}</Tag>}</h3>
    <ul className="dz-files">{(['PDF', 'STEP', 'DXF'] as const).map((type, index) => <li key={type}>
      <span>{type}</span>
      {files[index] ? <AttachmentButton attachment={files[index]} label={files[index]!.name} /> : <span className="text-muted">{type === 'DXF' ? 'None, optional' : 'Not attached'}</span>}
    </li>)}</ul>
    {part.drawingLock && !part.pendingRevision && <Note signal="active">{part.drawingLock}. The files change only through a revision the Director approves.</Note>}
    {!!part.drawingStages?.length && <>
      <h4 className="dz-sub">Orders with this drawing</h4>
      <ul className="dz-stages" aria-label="Orders with this drawing">{part.drawingStages.map((item) => <li key={item.orderCode}>
        <b>{orderLabel(item.orderCode)}</b>
        {item.stage && <Status signal={TONE_SIGNAL[REVISION_STAGE_TONE[item.stage]]}>{item.stage}</Status>}
        <span>{item.detail}</span>
      </li>)}</ul>
    </>}
  </section>
}

/** A revision waiting for the Director. Withdrawing it asks once more, because its files are deleted. */
function PendingRequest({ part }: { part: Part }) {
  const { refresh, notify } = useDemo()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = part.pendingRevision!
  const withdraw = async () => {
    setBusy(true); setError('')
    try {
      await withdrawRevision(pending.id)
      notify('success', `Rev ${pending.rev} of ${part.partNo} withdrawn.`)
      await refresh()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not withdraw the request.') }
    finally { setBusy(false); setAsking(false) }
  }
  return <section className="dz-request" role="group" aria-label={`Rev ${pending.rev} request`}>
    <p><b>Rev {pending.rev} is waiting for the Director</b><span>{pending.reason}</span><small>{pending.requestedBy}, {shortDate(pending.requestedAt)}. The current drawing stays in use until it is approved.</small></p>
    {asking ? <div className="dz-request-ask">
      <span>Withdraw Rev {pending.rev}? Its files are deleted.</span>
      <Button kind="quiet" disabled={busy} onClick={() => setAsking(false)}>Keep it</Button>
      <Button kind="delete" icon={I.trash} busy={busy} busyLabel="Withdrawing…" onClick={() => void withdraw()}>Withdraw and delete its files</Button>
    </div> : <Button icon={I.back} onClick={() => setAsking(true)}>Withdraw request</Button>}
    <FieldError>{error}</FieldError>
  </section>
}
