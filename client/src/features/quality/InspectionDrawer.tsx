import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { useEffect, useRef, useState } from 'react'
import { Boxes, FileText, History, ImageOff, Lock, Maximize2, PencilLine, ScanSearch, SkipForward, Stamp, TriangleAlert, X } from 'lucide-react'
import { DEFECTS, isEditable, isLocked, lockLabel, openLots, pieces, stampDay, STATUS_TONE, sumSegments, VERDICT_KEYS, VERDICT_LABEL } from '../../domain/quality'
import type { DefectCategory, LotSource, QualityBoardLot, QualityBoardPart, QualityFindingView, QualityVerdictView, VerdictPayload } from '../../domain/types'
import { assemblyLabel } from '../../domain/orders'
import { QualityRequestError, qualityPhotoUrl, saveVerdict } from '../../lib/quality-api'
import { attachmentUrl } from '../../lib/storage'
import { Drawer } from '../../shared/components/Drawer'
import { PdfViewer } from '../../shared/components/PdfViewer'
import { RevBadge, RevisionPendingTag } from '../../shared/components/Revision'
import { FilePreviewDialog, PriorityBadge, shortDate, StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'
import { PieceStack } from './PieceBar'
import { VerdictForm } from './VerdictForm'
import { useUnsaved } from '../../shared/frame/page-frame'

const SOURCE_TONE: Record<LotSource, 'blue' | 'purple' | 'amber' | 'red'> = { Delivery: 'blue', Replacement: 'purple', 'In-house machining': 'blue', 'Rework return': 'amber', 'Assembly issue': 'red' }
type Photo = { name: string; url: string }

/** "OK 3 · Rework 1 · by Quality Lead · 15 Oct" with each count in its colour. */
function VerdictStamp({ verdict }: { verdict: QualityVerdictView }) {
  const counts = VERDICT_KEYS.filter((key) => verdict.counts[key] > 0)
  return <p className={tw('q-stamp')}>
    <Stamp size={15} aria-hidden="true" />
    <span>{counts.map((key, index) => <span key={key}>{index > 0 && ' · '}<b className={tw(`q-count-${key}`)}>{VERDICT_LABEL[key]} {verdict.counts[key]}</b></span>)} · by {verdict.by} · <time dateTime={verdict.at}>{stampDay(verdict.at)}</time></span>
  </p>
}

export function FindingView({ kind, finding, onPhoto }: { kind: 'rework' | 'reject'; finding: QualityFindingView; onPhoto: (photo: Photo) => void }) {
  return <div className={tw(`q-finding-view q-finding-${kind}`)}>
    <div className="flex flex-wrap items-center gap-1.5"><strong className={tw(`q-count-${kind}`)}>{VERDICT_LABEL[kind]}</strong>{finding.defects.map((defect) => <span key={defect} className={tw('q-defect-tag')}>{defect}</span>)}</div>
    <p className={tw('q-remark')}>{finding.remark}</p>
    {finding.photos.length > 0 && <div className={tw('q-photo-strip')}>{finding.photos.map((photo) => <button key={photo.id} type="button" className={tw('q-photo-thumb')} aria-label={`Open photo ${photo.name}`} onClick={() => onPhoto({ name: photo.name, url: qualityPhotoUrl(photo) })}>
      <img src={qualityPhotoUrl(photo)} alt="" loading="lazy" decoding="async" draggable={false} />
    </button>)}</div>}
  </div>
}

/** The lot's closing state: approved pieces lock at once; the rest lock when PPC confirms. */
function LotState({ lot }: { lot: QualityBoardLot }) {
  if (!lot.verdict) return <StatusBadge tone="blue">Awaiting verdict</StatusBadge>
  const allOk = lot.verdict.counts.rework + lot.verdict.counts.reject === 0
  if (lot.finalizedAt) return <span className={tw('q-lock-chip')}><Lock size={12} aria-hidden="true" />{allOk ? 'All OK · locked' : `PPC confirmed ${stampDay(lot.finalizedAt)} · locked`}</span>
  return <StatusBadge tone="purple">Awaiting PPC</StatusBadge>
}

interface InspectionProps {
  part: QualityBoardPart
  defects?: readonly DefectCategory[]
  canInspect: boolean
  /** The part "Next to inspect" moves to, if any. */
  next?: QualityBoardPart
  onNext: () => void
  onClose: () => void
  onSaved: (part: QualityBoardPart) => void
  onBusy: (busy: boolean) => void
  onStale: () => void
  /** The order is on hold, for this reason: the part opens read-only. */
  hold?: string
}

/**
 * The drawer stays open while Quality moves from part to part; each part gets a fresh panel, so a
 * draft never carries over. Escape and the backdrop ask before discarding an unsaved inspection.
 */
export function InspectionDrawer({ part, arrivedByNext = false, ...props }: InspectionProps & { arrivedByNext?: boolean }) {
  const canClose = useRef<() => boolean>(() => true)
  return <Drawer label={`Inspect ${part.partNo}`} onClose={() => { if (canClose.current()) props.onClose() }}>
    <InspectionPanel key={part.id} part={part} canClose={canClose} focusTitle={arrivedByNext} {...props} />
  </Drawer>
}

/**
 * Everything Quality needs on one part: picture, view-only drawing, specs, each lot with its verdict,
 * findings and photos, and the verdict form for the lot being inspected. Locked parts open read-only.
 */
function InspectionPanel({ part, defects = DEFECTS, canInspect, next, onNext, onClose, onSaved, onBusy, onStale, canClose, focusTitle, hold }: InspectionProps & {
  canClose: { current: () => boolean }
  /** Moved here with "Next to inspect": the title takes focus, as the button that moved it is gone. */
  focusTitle: boolean
}) {
  const locked = isLocked(part)
  const [viewing, setViewing] = useState<'drawing' | 'preview' | null>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  // The lot whose form is open: by default (null) the oldest lot still waiting for a verdict; 'none' after Cancel.
  const [choice, setChoice] = useState<{ lotId: string; edit: boolean } | 'none' | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  // A failed save, with the lot it was for.
  const [error, setError] = useState<{ lotId: string; message: string } | null>(null)
  const [saved, setSaved] = useState('')
  const lots = [...part.lots].sort((a, b) => b.round - a.round)
  const picked = choice && choice !== 'none' ? choice : null
  const chosen = picked && part.lots.find((lot) => lot.id === picked.lotId && (picked.edit ? isEditable(lot) : !lot.verdict))
  const fallback = choice === 'none' ? undefined : [...openLots(part)].sort((a, b) => a.round - b.round)[0]
  const active = !canInspect || locked ? null : chosen ? { lot: chosen, edit: picked!.edit } : fallback ? { lot: fallback, edit: false } : null

  useUnsaved(dirty)
  useEffect(() => { onBusy(dirty || saving) }, [dirty, saving])
  useEffect(() => () => onBusy(false), [])
  useEffect(() => { setPreviewFailed(false) }, [part.preview?.id])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const title = useRef<HTMLHeadingElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (focusTitle) title.current?.focus() }, [])
  // After a save the form (and its Save button) is gone: hand focus to Next in the header.
  useEffect(() => { if (saved) nextButton.current?.focus() }, [saved])

  const discardOk = () => !dirty || window.confirm('Discard the unsaved inspection?')
  canClose.current = () => !saving && discardOk()
  const requestClose = () => { if (!saving && discardOk()) onClose() }
  const goNext = () => { if (!saving && discardOk()) onNext() }
  const choose = (lotId: string, edit: boolean) => { if (discardOk()) { setChoice({ lotId, edit }); setError(null); setSaved('') } }

  const submit = async (lot: QualityBoardLot, payload: VerdictPayload, photos: { rework: File[]; reject: File[] }) => {
    setSaving(true); setError(null); setSaved('')
    try {
      const { part: next } = await saveVerdict(part.id, lot.id, payload, photos)
      setChoice(null); setDirty(false)
      onSaved(next)
      setSaved(`Round ${lot.round} saved.`)
    } catch (failure) {
      setError({ lotId: lot.id, message: failure instanceof Error ? failure.message : 'Could not save the verdict.' })
      // The part changed under us (another inspector, or PPC confirmed): load the current state.
      if (failure instanceof QualityRequestError && failure.status === 409) onStale()
    } finally { setSaving(false) }
  }

  return <>
    <header className={tw('q-dhead')}>
      <div className={tw('q-dhead-title')}>
        <small>{assemblyLabel(part.machineCode, part.assemblyCode)} · {part.assemblyName}</small>
        <h2 ref={title} tabIndex={-1} className="outline-none" title={part.partNo}>{part.partNo}</h2>
        <p>{part.partName}</p>
      </div>
      {locked ? <span className={tw('q-lock-chip')}><Lock size={12} aria-hidden="true" />{lockLabel(part)}</span> : <StatusBadge tone={STATUS_TONE[part.status]}>{part.status}</StatusBadge>}
      {next && canInspect && <button ref={nextButton} type="button" className={tw('q-dnext')} title={`Next to inspect: ${next.partNo} · ${next.partName}`} onClick={goNext}>Next<SkipForward size={16} aria-hidden="true" /></button>}
      <button type="button" className={tw('q-close')} aria-label="Close inspection" onClick={requestClose}><X size={20} /></button>
    </header>

    <div className={tw('q-dbody')}>
      <PersistentMessage scope={`quality-${part.id}-saved`} text={saved} kind="success" onDismiss={() => setSaved('')} className={tw('q-saved')} />
      {hold !== undefined && <p className={tw('attention-line')}>Order on hold{hold ? `: ${hold}` : ''}. Inspection waits until the Director resumes it.</p>}

      <div className={tw('q-dhero')}>
        <div className="grid content-start gap-3">
          <button type="button" className={tw('q-dpreview')} disabled={!part.preview || previewFailed} aria-label={`Enlarge preview of ${part.partNo}`} onClick={() => setViewing('preview')}>
            {part.preview && !previewFailed
              ? <><img src={attachmentUrl(part.preview)} alt="" decoding="async" draggable={false} onError={() => setPreviewFailed(true)} /><span className={tw('q-dpreview-zoom')} aria-hidden="true"><Maximize2 size={16} /></span></>
              : <span className="grid justify-items-center gap-2 text-small font-bold text-muted"><ImageOff size={30} aria-hidden="true" />No preview</span>}
          </button>
          <button type="button" className={tw('button button-primary q-touch')} disabled={!part.drawing} onClick={() => setViewing('drawing')}><FileText size={16} aria-hidden="true" />View drawing</button>
          {(!!part.drawing?.rev || !!part.revisionPending) && <span className="flex flex-wrap items-center justify-center gap-1.5"><RevBadge rev={part.drawing?.rev} /><RevisionPendingTag pending={part.revisionPending ? { rev: part.revisionPending } : undefined} /></span>}
        </div>
        <dl className={tw('q-specs')}>
          <div className={tw('q-spec-hero')}><dt>Quantity</dt><dd>{part.quantity}<small>{part.units > 1 ? `pcs · ${part.quantity / part.units} × ${part.units} machines` : 'pcs'}</small></dd></div>
          <div><dt>Priority</dt><dd><PriorityBadge priority={part.priority} /></dd></div>
          <div><dt>Material</dt><dd>{part.material || '—'}</dd></div>
          <div><dt>Hardening</dt><dd>{part.hardening || '—'}</dd></div>
          <div><dt>Surface treatment</dt><dd>{part.surfaceTreatment || '—'}</dd></div>
          <div><dt>Vendor</dt><dd>{part.vendorName || '—'}</dd></div>
        </dl>
      </div>

      <section className={tw('q-dsection')} aria-label="Pieces">
        <h3 className={tw('q-dsection-title')}><Boxes size={16} aria-hidden="true" />Pieces</h3>
        <PieceStack totals={sumSegments([part])} size="lg" />
      </section>

      <section className={tw('q-dsection')} aria-label="Inspection lots">
        <h3 className={tw('q-dsection-title')}><History size={16} aria-hidden="true" />Inspection lots<span className={tw('count-chip')}>{part.lots.length}</span></h3>
        {/* Shown here when the form it came from has closed, e.g. PPC withdrew the lot or another inspector saved it. */}
        <PersistentMessage scope={`quality-${part.id}-error`} text={error && active?.lot.id !== error.lotId ? error.message : ''} onDismiss={() => setError(null)} className={tw('q-error')} />
        {lots.length ? <ol className={tw('q-lots')}>{lots.map((lot) => {
          const open = active?.lot.id === lot.id
          return <li key={lot.id} className={tw('q-lot')} data-state={!lot.verdict ? 'open' : lot.finalizedAt ? 'final' : 'pending'}>
            <span className={tw('q-lot-round')} aria-hidden="true">{lot.round}</span>
            <div className={tw('q-lot-card')}>
              <div className={tw('q-lot-head')}>
                <strong>Round {lot.round}</strong>
                <StatusBadge tone={SOURCE_TONE[lot.source]}>{lot.source}</StatusBadge>
                <span className={tw('q-lot-qty')}>{pieces(lot.qty)}</span>
                <span className={tw('q-lot-when')}>Received {shortDate(lot.deliveredAt)}{lot.vendorName ? ` · ${lot.vendorName}` : ''}</span>
              </div>
              <div className={tw('q-lot-chips')}>
                <LotState lot={lot} />
                {lot.drawingRevised && <StatusBadge tone="amber">Drawing revised since</StatusBadge>}
              </div>
              {lot.issueRemark && <p className={tw('q-issue')}><TriangleAlert size={15} aria-hidden="true" /><span><b>Assembly issue</b>{lot.issueRemark}</span></p>}
              {lot.verdict && !(open && active?.edit) && <>
                <VerdictStamp verdict={lot.verdict} />
                {(['rework', 'reject'] as const).map((key) => lot.verdict!.findings[key] && <FindingView key={key} kind={key} finding={lot.verdict!.findings[key]!} onPhoto={setPhoto} />)}
              </>}
              {open
                // Keyed by lot, not revision: a reload after a 409 keeps the draft, and Save sends the new revision.
                ? <VerdictForm key={`${lot.id}:${active.edit}`} lot={lot} revision={part.qualityRevision} defects={defects} saving={saving} error={error?.lotId === lot.id ? error.message : ''}
                  onDirty={setDirty} onPhoto={setPhoto} onSubmit={(payload, photos) => void submit(lot, payload, photos)}
                  onCancel={() => { if (discardOk()) { setChoice('none'); setError(null) } }} />
                : canInspect && !locked && (!lot.verdict
                  ? <button type="button" className={`${tw('button button-secondary q-touch')} justify-self-start`} onClick={() => choose(lot.id, false)}><ScanSearch size={16} aria-hidden="true" />Inspect round {lot.round}</button>
                  : isEditable(lot) && <button type="button" className={`${tw('button button-secondary q-touch')} justify-self-start`} onClick={() => choose(lot.id, true)}><PencilLine size={16} aria-hidden="true" />Edit verdict</button>)}
            </div>
          </li>
        })}</ol> : <p className={tw('q-empty')}>Nothing received yet.</p>}
      </section>
      {!!part.supersededLots?.length && <section className={tw('q-dsection')} aria-label="Superseded inspections">
        <h3 className={tw('q-dsection-title')}><History size={16} aria-hidden="true" />Superseded inspections<span className={tw('count-chip')}>{part.supersededLots.length}</span></h3>
        <ol className={tw('q-lots')}>{part.supersededLots.map((lot) => <li key={lot.id} className={tw('q-lot')}>
          <span className={tw('q-lot-round')} aria-hidden="true">{lot.round}</span>
          <div className={tw('q-lot-card')}><div className={tw('q-lot-head')}><strong>Round {lot.round}</strong><StatusBadge tone="neutral">{lot.supersededByRev ? 'Obsolete' : 'Superseded'}</StatusBadge><span className={tw('q-lot-qty')}>{pieces(lot.qty)}</span></div>
            <p className="mt-2 text-small text-muted">{lot.supersededByRev ? `Drawing Rev ${lot.supersededByRev} made these pieces obsolete.` : 'A later machining operation requires a new inspection. Earlier results remain here for history.'}</p>
            {lot.verdict ? <VerdictStamp verdict={lot.verdict} /> : <p className="mt-2 text-small text-muted">No verdict was recorded.</p>}
          </div>
        </li>)}</ol>
      </section>}
    </div>

    {viewing === 'drawing' && part.drawing && <PdfViewer attachment={part.drawing} onClose={() => setViewing(null)} />}
    {viewing === 'preview' && part.preview && <FilePreviewDialog attachment={part.preview} url={attachmentUrl(part.preview)} downloadable={false} onClose={() => setViewing(null)} />}
    {photo && <FilePreviewDialog attachment={{ name: photo.name, type: 'IMAGE' }} url={photo.url} downloadable={false} kind={{ kicker: 'INSPECTION PHOTO', label: 'Inspection photo' }} onClose={() => setPhoto(null)} />}
  </>
}
