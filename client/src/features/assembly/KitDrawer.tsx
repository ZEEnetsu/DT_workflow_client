import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useState } from 'react'
import { Boxes, FileText, ImageOff, ListChecks, Stamp, TriangleAlert, X } from 'lucide-react'
import { canRaiseIssue, issuePiecesText, issueSources, kitSegments, okOf, pendingText, PENDING_TONE, SHORT_STATUS, STATUS_TONE } from '../../domain/assembly'
import { pcs, stampDay } from '../../domain/quality'
import type { AssemblyBoardAssembly, AssemblyBoardPart } from '../../domain/types'
import { assemblyLabel, modelCodeOf } from '../../domain/orders'
import { Drawer } from '../../shared/components/Drawer'
import { PdfViewer } from '../../shared/components/PdfViewer'
import { PartPreview, PriorityBadge, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { OkRing } from '../quality/PieceBar'
import { issueText, KitStack, kitsText } from './kit'
import { RaiseIssueDialog } from './RaiseIssueDialog'

/** One part of the kit: picture, specs, OK count for every machine, view-only drawing, Quality's stamps, what is pending and its issues. */
function KitPart({ part, machineName, canRaise, onDrawing, onRaise }: { part: AssemblyBoardPart; machineName: (serial?: number) => string; canRaise: boolean; onDrawing: () => void; onRaise: () => void }) {
  const ok = okOf(part)
  const done = ok >= part.required
  // Material, hardening and surface read clearly on their own ("EN8 · 45 HRC · Black oxide"); blanks are left out.
  const specs = [{ label: 'Material', value: part.material }, { label: 'Hardening', value: part.hardening }, { label: 'Surface treatment', value: part.surfaceTreatment }].filter((spec) => spec.value.trim())
  return <li className={tw('asm-part')} data-done={done}>
    <span className={tw('asm-part-media')}>{part.preview ? <PartPreview part={part} downloadable={false} /> : <ImageOff size={22} aria-label="No preview" />}</span>
    <div className={tw('asm-part-main')}>
      <span className={tw('asm-part-top')}><span className={tw('part-code')}>{part.partNo}</span><PriorityBadge priority={part.priority} /></span>
      <strong>{part.partName}</strong>
      <p className={tw('asm-specs')}>{specs.length ? specs.map((spec, index) => <span key={spec.label} title={spec.label}>{index > 0 && <i aria-hidden="true">· </i>}{spec.value}</span>) : <i>No material or treatment given</i>}</p>
      <KitStack segments={kitSegments([part])} total={part.required} />
    </div>
    <span className={tw('asm-part-count')} data-done={done} aria-label={`${ok} of ${part.required} OK, ${part.quantity} per machine`}><b>{ok}<small>/{part.required}</small></b><span>{part.required === part.quantity ? 'OK' : `OK · ${part.quantity}/machine`}</span></span>
    <div className={tw('asm-part-foot')}>
      <div className={tw('asm-part-row')}>
        {part.drawing
          ? <button type="button" className={tw('button button-secondary q-touch')} onClick={onDrawing}><FileText size={16} aria-hidden="true" />View drawing</button>
          : <span className={tw('q-lock-chip')}><FileText size={12} aria-hidden="true" />No drawing yet</span>}
        {part.stamps.map((stamp, index) => <p key={index} className={tw('q-stamp')}><Stamp size={15} aria-hidden="true" /><span><b className={tw('q-count-ok')}>OK {stamp.ok}</b> · {stamp.by} · <time dateTime={stamp.at}>{stampDay(stamp.at)}</time></span></p>)}
        {canRaise && <button type="button" className={tw('asm-raise')} onClick={onRaise}><TriangleAlert size={16} aria-hidden="true" />Raise issue</button>}
      </div>
      {part.pending.length > 0 && <div className={tw('asm-chips')} aria-label="Pending pieces">{part.pending.map((item) => <StatusBadge key={item.label} tone={PENDING_TONE[item.label]}>{pendingText(item)}</StatusBadge>)}</div>}
      {part.openIssues.map((issue) => <p key={issue.id} className={tw('q-issue')}><TriangleAlert size={15} aria-hidden="true" /><span><b>{machineName(issue.serial)} · {pcs(issue.pieces)}</b>{issue.remark} · {issue.raisedBy} · {stampDay(issue.raisedAt)}</span></p>)}
    </div>
  </li>
}

/**
 * An assembly's kit in the side drawer: a header band with each machine's build and the OK ring, the open
 * issues, the kit bar for every machine, and every MFG part. Raise issue sends approved pieces of a part
 * back to Quality, from a machine building it or from the kit pool.
 */
export function KitDrawer({ assembly, canWrite, onClose, onBusy, onRaise }: {
  assembly: AssemblyBoardAssembly
  canWrite: boolean
  onClose: () => void
  onBusy: (busy: boolean) => void
  onRaise: (part: AssemblyBoardPart, input: { pieces: number; remark: string; serial?: number }) => Promise<void>
}) {
  const [drawing, setDrawing] = useState<AssemblyBoardPart | null>(null)
  const [raisingId, setRaisingId] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const raising = assembly.parts.find((part) => part.id === raisingId)
  const machineName = (serial?: number) => serial === undefined ? 'Kit pool' : assembly.serials.find((cell) => cell.serial === serial)?.name ?? `Machine ${serial}`
  const issues = assembly.parts.flatMap((part) => part.openIssues.map((issue) => ({ ...issue, partNo: part.partNo })))
  const { kit } = assembly

  useEffect(() => { onBusy(!!raising) }, [raising])
  useEffect(() => () => onBusy(false), [])

  return <Drawer label={`Kit ${assemblyLabel(assembly.machineCode, assembly.code)}`} onClose={onClose}>
    <header className={tw('q-machine-band asm-dhead')}>
      <span className={tw('q-band-mark')}>{modelCodeOf(assembly.machineCode)}</span>
      <div className={tw('q-band-title')}><small>ASSEMBLY {assembly.code}</small><h2>{assembly.name}</h2></div>
      <OkRing ok={kit.ok} total={kit.pieces} tone="band" />
      <button type="button" className={tw('asm-dclose')} aria-label="Close kit" onClick={onClose}><X size={20} /></button>
      <div className={tw('asm-dhead-chips')}>
        <span className={tw('q-band-hot')}>{kitsText(assembly)}</span>
        {assembly.issue && <span className={tw('asm-band-issue')}><TriangleAlert size={13} aria-hidden="true" />{issueText(assembly)}</span>}
        <span className={tw('q-band-chip')}><b>{kit.parts}</b>{kit.parts === 1 ? 'part' : 'parts'}</span>
      </div>
    </header>

    <div className={tw('q-dbody')}>
      <PersistentMessage scope={`kit-${assembly.key}-saved`} text={saved} kind="success" onDismiss={() => setSaved('')} className={tw('q-saved')} />
      <section className={tw('q-dsection')} aria-label="Machines">
        <ul className={tw('asm-dmachines')}>{assembly.serials.map((cell) => <li key={cell.serial}>
          <b>{cell.name}</b><StatusBadge tone={cell.issue ? 'red' : STATUS_TONE[cell.status]}>{SHORT_STATUS[cell.status]}</StatusBadge>
          {cell.build && <small>{cell.build.status === 'Completed' ? `${cell.build.completedBy ?? cell.build.startedBy} · ${stampDay(cell.build.completedAt ?? cell.build.startedAt)}` : `${cell.build.startedBy} · ${stampDay(cell.build.startedAt)}`}</small>}
        </li>)}</ul>
      </section>
      {issues.length > 0 && <section className={tw('asm-callout')} aria-label="Open issues">
        <span aria-hidden="true"><TriangleAlert size={20} /></span>
        <div>
          <strong>{issues.length === 1 ? '1 open issue' : `${issues.length} open issues`} · {issuePiecesText(assembly.parts)}</strong>
          <ul>{issues.map((issue) => <li key={issue.id}><b>{machineName(issue.serial)} · {issue.partNo} · {pcs(issue.pieces)}</b> · {issue.remark} · {issue.raisedBy} · {stampDay(issue.raisedAt)}</li>)}</ul>
        </div>
      </section>}

      <section className={tw('q-dsection')} aria-label="Kit">
        <h3 className={tw('q-dsection-title')}><Boxes size={16} aria-hidden="true" />Kit<span className={tw('count-chip')}>{kit.ok} of {kit.pieces} OK</span></h3>
        <KitStack segments={kitSegments(assembly.parts)} total={kit.pieces} size="lg" legend />
      </section>

      <section className={tw('q-dsection')} aria-label="Parts">
        <h3 className={tw('q-dsection-title')}><ListChecks size={16} aria-hidden="true" />Parts<span className={tw('count-chip')}>{assembly.parts.length}</span></h3>
        {assembly.parts.length
          ? <ul className={tw('asm-parts')}>{assembly.parts.map((part) => <KitPart key={part.id} part={part} machineName={machineName}
            canRaise={canWrite && canRaiseIssue(assembly, part) && issueSources(assembly, part).length > 0}
            onDrawing={() => setDrawing(part)} onRaise={() => { setSaved(''); setRaisingId(part.id) }} />)}</ul>
          : <p className={tw('q-empty')}>No MFG parts in this assembly.</p>}
      </section>
    </div>

    {drawing?.drawing && <PdfViewer attachment={drawing.drawing} onClose={() => setDrawing(null)} />}
    {raising && <RaiseIssueDialog key={raising.id} assembly={assembly} part={raising} onClose={() => setRaisingId(null)}
      onSubmit={async (input) => { await onRaise(raising, input); setSaved(`${pcs(input.pieces)} of ${raising.partNo} sent back to Quality from ${machineName(input.serial)}.`) }} />}
  </Drawer>
}
