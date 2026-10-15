import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Camera, Check, CheckCheck, CircleCheck, Lock, Minus, Plus, Stamp, Trash2 } from 'lucide-react'
import { MAX_PHOTOS, MAX_REMARK, pieces, VERDICT_KEYS, VERDICT_LABEL, verdictProblem, type VerdictKey } from '../../domain/quality'
import type { AttachmentRef, DefectCategory, QualityBoardLot, QualityFindingView, VerdictPayload } from '../../domain/types'
import { downscalePhoto } from '../../lib/image-resize'
import { qualityPhotoUrl } from '../../lib/quality-api'
import { BusyIcon } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

type FindingKey = 'rework' | 'reject'
const FINDINGS: FindingKey[] = ['rework', 'reject']
interface AddedPhoto { id: string; file: File; url: string }
interface FindingState { defects: DefectCategory[]; remark: string; kept: AttachmentRef[]; added: AddedPhoto[] }
const fromView = (finding?: QualityFindingView): FindingState => ({ defects: finding?.defects ?? [], remark: finding?.remark ?? '', kept: finding?.photos ?? [], added: [] })
const sameFinding = (a: FindingState, b: FindingState) => a.remark === b.remark && a.added.length === b.added.length
  && a.defects.length === b.defects.length && a.defects.every((defect) => b.defects.includes(defect))
  && a.kept.map((photo) => photo.id).join() === b.kept.map((photo) => photo.id).join()
const photoTypes = ['image/png', 'image/jpeg']

/** One count with large − / + buttons around a number field. */
function Stepper({ kind, value, min, canAdd, onChange, locked }: { kind: VerdictKey; value: number; min: number; canAdd: boolean; onChange: (value: number) => void; locked: number }) {
  const id = useId()
  const label = VERDICT_LABEL[kind]
  return <div className={tw(`q-stepper q-stepper-${kind}`)}>
    <label htmlFor={id} className={tw('q-stepper-label')}><i className={tw(`q-dot q-seg-${kind}`)} aria-hidden="true" />{label}</label>
    <div className={tw('q-stepper-row')}>
      <button type="button" className={tw('q-step-btn')} aria-label={`One less ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={20} /></button>
      <input id={id} className={tw('q-step-input')} type="number" inputMode="numeric" min={min} step={1} value={value}
        onChange={(event) => { const next = Number(event.target.value); onChange(Number.isFinite(next) ? Math.max(0, Math.floor(next)) : 0) }} />
      <button type="button" className={tw('q-step-btn')} aria-label={`One more ${label}`} disabled={!canAdd} onClick={() => onChange(value + 1)}><Plus size={20} /></button>
    </div>
    {locked > 0 && <span className={tw('q-lock-chip')}><Lock size={12} aria-hidden="true" />{locked} approved · locked</span>}
  </div>
}

function PhotoThumb({ src, name, onOpen, onRemove }: { src: string; name: string; onOpen: () => void; onRemove: () => void }) {
  return <div className={tw('q-photo')}>
    <button type="button" className={tw('q-photo-open')} aria-label={`Open photo ${name}`} onClick={onOpen}><img src={src} alt="" loading="lazy" decoding="async" draggable={false} /></button>
    <button type="button" className={tw('q-photo-remove')} aria-label={`Remove photo ${name}`} onClick={onRemove}><Trash2 size={14} aria-hidden="true" />Remove</button>
  </div>
}

/**
 * Quality's verdict on one lot: how many pieces are OK, need rework or are rejected, and for rework and
 * reject what is wrong (defects, a remark, optional photos). Editing an earlier verdict needs a reason
 * and can never take approved pieces back.
 */
export function VerdictForm({ lot, revision, defects, saving, error, onDirty, onSubmit, onCancel, onPhoto }: {
  lot: QualityBoardLot
  revision: number
  defects: readonly DefectCategory[]
  saving: boolean
  error: string
  onDirty: (dirty: boolean) => void
  onSubmit: (payload: VerdictPayload, photos: { rework: File[]; reject: File[] }) => void
  onCancel: () => void
  onPhoto: (photo: { name: string; url: string }) => void
}) {
  const before = lot.verdict
  const initialCounts = useMemo(() => before?.counts ?? { ok: 0, rework: 0, reject: 0 }, [before])
  const initialFindings = useMemo(() => ({ rework: fromView(before?.findings.rework), reject: fromView(before?.findings.reject) }), [before])
  const [counts, setCounts] = useState(initialCounts)
  const [findings, setFindings] = useState<Record<FindingKey, FindingState>>(initialFindings)
  const [reason, setReason] = useState('')
  const [preparing, setPreparing] = useState(0)
  const [photoNote, setPhotoNote] = useState<Partial<Record<FindingKey, string>>>({})
  // The draft as last sent: a server error describes that draft, so any edit since shows the form's own state again.
  const [sent, setSent] = useState('')
  const reasonId = useId()
  const urls = useRef(new Set<string>())

  const allocated = counts.ok + counts.rework + counts.reject
  const changed = VERDICT_KEYS.some((key) => counts[key] !== initialCounts[key]) || FINDINGS.some((key) => counts[key] > 0 && !sameFinding(findings[key], initialFindings[key]))
  const dirty = changed || !!reason.trim()
  const problem = before && !changed ? 'Change a count or finding to save.' : verdictProblem({
    counts, reason,
    findings: { rework: { ...findings.rework, photoCount: findings.rework.kept.length + findings.rework.added.length }, reject: { ...findings.reject, photoCount: findings.reject.kept.length + findings.reject.added.length } },
  }, lot)
  const draft = JSON.stringify([counts, reason, FINDINGS.map((key) => [findings[key].defects, findings[key].remark, findings[key].kept.map((photo) => photo.id), findings[key].added.map((photo) => photo.id)])])
  const failure = draft === sent ? error : ''

  useEffect(() => { onDirty(dirty) }, [dirty])
  useEffect(() => () => { onDirty(false); for (const url of urls.current) URL.revokeObjectURL(url) }, [])

  const setCount = (key: VerdictKey, value: number) => setCounts((current) => ({ ...current, [key]: value }))
  const patch = (key: FindingKey, change: Partial<FindingState>) => setFindings((current) => ({ ...current, [key]: { ...current[key], ...change } }))
  const toggleDefect = (key: FindingKey, defect: DefectCategory) => setFindings((current) => {
    const list = current[key].defects
    return { ...current, [key]: { ...current[key], defects: list.includes(defect) ? list.filter((item) => item !== defect) : [...list, defect] } }
  })
  const removeAdded = (key: FindingKey, photo: AddedPhoto) => {
    URL.revokeObjectURL(photo.url); urls.current.delete(photo.url)
    setFindings((current) => ({ ...current, [key]: { ...current[key], added: current[key].added.filter((item) => item.id !== photo.id) } }))
  }

  // Phone photos are scaled down before upload; anything that is still not PNG or JPEG is left out.
  const addPhotos = async (key: FindingKey, list: FileList | null) => {
    const files = [...list ?? []]
    if (!files.length) return
    const room = MAX_PHOTOS - findings[key].kept.length - findings[key].added.length
    setPreparing((value) => value + 1)
    try {
      const ready = (await Promise.all(files.slice(0, Math.max(0, room)).map(downscalePhoto))).filter((file) => photoTypes.includes(file.type))
      const added = ready.map((file) => {
        const url = URL.createObjectURL(file)
        urls.current.add(url)
        return { id: url, file, url }
      })
      setFindings((current) => ({ ...current, [key]: { ...current[key], added: [...current[key].added, ...added] } }))
      setPhotoNote((current) => ({ ...current, [key]: files.length > room ? `Up to ${MAX_PHOTOS} photos per finding.` : ready.length < files.length ? 'Only PNG or JPEG photos can be added.' : '' }))
    } finally { setPreparing((value) => value - 1) }
  }

  const submit = () => {
    if (problem || saving || preparing) return
    setSent(draft)
    const findingPayload = (key: FindingKey) => ({ defects: findings[key].defects, remark: findings[key].remark.trim(), ...(before ? { keepPhotoIds: findings[key].kept.map((photo) => photo.id) } : {}) })
    onSubmit({
      qualityRevision: revision,
      counts,
      findings: Object.fromEntries(FINDINGS.filter((key) => counts[key] > 0).map((key) => [key, findingPayload(key)])),
      ...(before ? { reason: reason.trim() } : {}),
    }, {
      rework: counts.rework > 0 ? findings.rework.added.map((photo) => photo.file) : [],
      reject: counts.reject > 0 ? findings.reject.added.map((photo) => photo.file) : [],
    })
  }

  const allocationState = allocated === lot.qty ? 'done' : allocated > lot.qty ? 'over' : 'short'
  return <form className={tw('q-form')} aria-label={before ? `Edit verdict for round ${lot.round}` : `Verdict for round ${lot.round}`} onSubmit={(event) => { event.preventDefault(); submit() }}>
    <div className={tw('q-form-head')}>
      <strong>{before ? 'Edit verdict' : 'Verdict'} · {pieces(lot.qty)}</strong>
      <button type="button" className={tw('q-all-ok')} onClick={() => setCounts({ ok: lot.qty, rework: 0, reject: 0 })}><CheckCheck size={17} aria-hidden="true" />All OK</button>
    </div>
    <div className={tw('q-steppers')}>
      {VERDICT_KEYS.map((key) => <Stepper key={key} kind={key} value={counts[key]} min={key === 'ok' ? before?.counts.ok ?? 0 : 0} canAdd={allocated < lot.qty} locked={key === 'ok' ? before?.counts.ok ?? 0 : 0} onChange={(value) => setCount(key, value)} />)}
    </div>
    <div className={tw('q-alloc')}>
      <span className={tw('q-stack q-stack-lg')} aria-hidden="true">
        {VERDICT_KEYS.map((key) => counts[key] > 0 && <span key={key} className={tw(`q-seg-${key}`)} style={{ flexGrow: counts[key] }} />)}
        {allocated < lot.qty && <span className={tw('q-seg-free')} style={{ flexGrow: lot.qty - allocated }} />}
      </span>
      <span className={tw('q-alloc-text')} data-state={allocationState} aria-live="polite"><b>{allocated}</b> of {lot.qty} allocated</span>
    </div>

    {FINDINGS.filter((key) => counts[key] > 0).map((key) => {
      const label = VERDICT_LABEL[key]
      const finding = findings[key]
      const photos = finding.kept.length + finding.added.length
      return <div key={key} role="group" aria-label={`${label} finding`} className={tw(`q-finding q-finding-${key}`)}>
        <p className={tw('q-finding-title')}>{label} · {pieces(counts[key])}</p>
        <div role="group" aria-label={`${label} defects`} className={tw('q-defects')}>
          {defects.map((defect) => {
            const on = finding.defects.includes(defect)
            return <button key={defect} type="button" aria-pressed={on} className={tw('q-defect')} onClick={() => toggleDefect(key, defect)}>{on && <Check size={14} aria-hidden="true" />}{defect}</button>
          })}
        </div>
        <label className={tw('q-field')}>
          <span>Remark</span>
          <textarea className={tw('q-textarea')} aria-label={`${label} remark`} rows={3} maxLength={MAX_REMARK} value={finding.remark} onChange={(event) => patch(key, { remark: event.target.value })} />
        </label>
        <div className={tw('q-photos')} aria-label={`${label} photos`} role="group">
          {finding.kept.map((photo) => <PhotoThumb key={photo.id} src={qualityPhotoUrl(photo)} name={photo.name} onOpen={() => onPhoto({ name: photo.name, url: qualityPhotoUrl(photo) })} onRemove={() => patch(key, { kept: finding.kept.filter((item) => item.id !== photo.id) })} />)}
          {finding.added.map((photo) => <PhotoThumb key={photo.id} src={photo.url} name={photo.file.name} onOpen={() => onPhoto({ name: photo.file.name, url: photo.url })} onRemove={() => removeAdded(key, photo)} />)}
          {photos < MAX_PHOTOS && <label className={tw('q-photo-add')}>
            <Camera size={20} aria-hidden="true" /><span>{preparing ? 'Preparing…' : 'Add photo'}</span>
            <input type="file" accept="image/png,image/jpeg" capture="environment" multiple aria-label={`Add ${label.toLowerCase()} photos`} onChange={(event) => { const files = event.target.files; void addPhotos(key, files).finally(() => { event.target.value = '' }) }} />
          </label>}
        </div>
        {photoNote[key] && <p className={tw('q-note')}>{photoNote[key]}</p>}
      </div>
    })}

    {before && <label className={tw('q-field')} htmlFor={reasonId}>
      <span>Reason for the change</span>
      <textarea id={reasonId} className={tw('q-textarea')} rows={2} maxLength={MAX_REMARK} value={reason} onChange={(event) => setReason(event.target.value)} />
    </label>}

    <div className={tw('q-savebar')}>
      <div className={tw('q-savebar-status')}>
        {failure ? <p role="alert" className={tw('q-error')}>{failure}</p>
          : problem ? <p className={tw('q-problem')}>{problem}</p>
          : <p className={tw('q-ready')}><CircleCheck size={15} aria-hidden="true" />Ready to save</p>}
      </div>
      <button type="button" className={tw('button button-ghost q-touch')} disabled={saving} onClick={onCancel}>Cancel</button>
      <button type="submit" className={tw('q-save')} disabled={!!problem || saving || preparing > 0}><BusyIcon busy={saving} icon={Stamp} size={17} />{saving ? 'Saving…' : before ? 'Save changes' : 'Save verdict'}</button>
    </div>
  </form>
}
