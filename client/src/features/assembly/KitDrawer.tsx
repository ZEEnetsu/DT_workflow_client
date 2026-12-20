import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useState } from 'react'
import { FileText, ImageOff, TriangleAlert } from 'lucide-react'
import { canRaiseIssue, issuePiecesText, issueSources, kitSegments, okOf, pendingText, PENDING_TONE, SHORT_STATUS, STATUS_TONE } from '../../domain/assembly'
import { pcs, stampDay } from '../../domain/quality'
import type { AssemblyBoardAssembly, AssemblyBoardPart } from '../../domain/types'
import { assemblyLabel } from '../../domain/orders'
import { PdfViewer } from '../../shared/components/PdfViewer'
import { PartPreview, PriorityBadge, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { Button } from '../../shared/ui/Button'
import { Section } from '../../shared/ui/Details'
import { Message } from '../../shared/ui/Message'
import { DetailsDrawer } from '../../shared/ui/SidePanel'
import { Mark, Note } from '../../shared/ui/Status'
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
          ? <Button icon={FileText} className={tw('q-touch')} onClick={onDrawing}>View drawing</Button>
          : <span className="text-small text-muted">No drawing yet</span>}
        {part.stamps.map((stamp, index) => <p key={index} className={tw('q-stamp')}><Mark signal="done" /><span><b className={tw('q-count-ok')}>OK {stamp.ok}</b> · {stamp.by} · <time dateTime={stamp.at}>{stampDay(stamp.at)}</time></span></p>)}
        {canRaise && <Button kind="reject" icon={TriangleAlert} className={`${tw('q-touch')} ml-auto`} onClick={onRaise}>Raise issue</Button>}
      </div>
      {part.pending.length > 0 && <div className={tw('asm-chips')} aria-label="Pending pieces">{part.pending.map((item) => <StatusBadge key={item.label} tone={PENDING_TONE[item.label]}>{pendingText(item)}</StatusBadge>)}</div>}
      {part.openIssues.map((issue) => <Note key={issue.id} signal="problem"><b className="font-semibold">{machineName(issue.serial)} · {pcs(issue.pieces)}</b> {issue.remark} · {issue.raisedBy} · {stampDay(issue.raisedAt)}</Note>)}
    </div>
  </li>
}

/**
 * An assembly's kit in the side drawer: the open issues, each machine's build, the kit bar for every machine,
 * and every MFG part. Raise issue sends approved pieces of a part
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

  return <><DetailsDrawer label={`Kit ${assemblyLabel(assembly.machineCode, assembly.code)}`} title={assembly.name} line={`${assemblyLabel(assembly.machineCode, assembly.code)} · ${kitsText(assembly)}`} closeLabel="Close kit" onClose={onClose}>
    <PersistentMessage scope={`kit-${assembly.key}-saved`} text={saved} kind="success" onDismiss={() => setSaved('')} className={tw('q-saved')} />
    {assembly.issue && <section aria-label="Open issues"><Message live={false} title={issues.length ? `${issues.length === 1 ? '1 open issue' : `${issues.length} open issues`} · ${issuePiecesText(assembly.parts)}` : issueText(assembly)}>
      {issues.length > 0 && <ul className="m-0 grid list-none gap-1 p-0">{issues.map((issue) => <li key={issue.id}>{machineName(issue.serial)} · {issue.partNo} · {pcs(issue.pieces)} · {issue.remark} · {issue.raisedBy} · {stampDay(issue.raisedAt)}</li>)}</ul>}
    </Message></section>}

    <Section title="Machines"><ul className="pn-rows" aria-label="Machines">{assembly.serials.map((cell) => <li key={cell.serial}>
      <div><b>{cell.name}</b>{cell.build && <small>{cell.build.status === 'Completed' ? `${cell.build.completedBy ?? cell.build.startedBy} · ${stampDay(cell.build.completedAt ?? cell.build.startedAt)}` : `${cell.build.startedBy} · ${stampDay(cell.build.startedAt)}`}</small>}</div>
      <StatusBadge tone={cell.issue ? 'red' : STATUS_TONE[cell.status]}>{SHORT_STATUS[cell.status]}</StatusBadge>
    </li>)}</ul></Section>

    <Section title="Kit" aside={<small>{kit.ok} of {kit.pieces} OK</small>}><KitStack segments={kitSegments(assembly.parts)} total={kit.pieces} legend /></Section>

    <Section title="Parts" aside={<small>{assembly.parts.length}</small>}>
      {assembly.parts.length
        ? <ul className={tw('asm-parts')}>{assembly.parts.map((part) => <KitPart key={part.id} part={part} machineName={machineName}
          canRaise={canWrite && canRaiseIssue(assembly, part) && issueSources(assembly, part).length > 0}
          onDrawing={() => setDrawing(part)} onRaise={() => { setSaved(''); setRaisingId(part.id) }} />)}</ul>
        : <p>No MFG parts in this assembly.</p>}
    </Section>
  </DetailsDrawer>
    {drawing?.drawing && <PdfViewer attachment={drawing.drawing} onClose={() => setDrawing(null)} />}
    {raising && <RaiseIssueDialog key={raising.id} assembly={assembly} part={raising} onClose={() => setRaisingId(null)}
      onSubmit={async (input) => { await onRaise(raising, input); setSaved(`${pcs(input.pieces)} of ${raising.partNo} sent back to Quality from ${machineName(input.serial)}.`) }} />}
  </>
}
