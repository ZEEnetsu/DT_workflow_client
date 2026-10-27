import { useState } from 'react'
import { Link } from 'react-router'
import { attachmentBlob, loadState } from '../../lib/storage'
import { commitLegacyMigration, previewLegacyMigration } from '../../lib/workflow-api'
import type { Part } from '../../domain/types'

const hasLocalRecords = () => !!window.localStorage.getItem('denso-tech-demo-v1')

export function MigrationPage() {
  const [local] = useState(loadState)
  const [available] = useState(hasLocalRecords)
  const [selected, setSelected] = useState<string[]>([])
  const [vendors, setVendors] = useState(false)
  const [history, setHistory] = useState(false)
  const [preview, setPreview] = useState<{ id: string | null; issues: string[]; summary: { parts: number; files: number; vendors: number; legacyEvents: number } } | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const toggle = (id: string) => { setPreview(null); setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]) }
  const chosen = local.parts.filter((part) => selected.includes(part.id))
  const sourceAudit = history ? local.audit.filter((event) => selected.includes(event.partId)) : []
  const prepare = async () => {
    setError(''); setBusy(true); setPreview(null)
    try {
      const form = new FormData()
      form.append('payload', JSON.stringify({ parts: chosen, machines: local.machines.filter((machine) => chosen.some((part) => part.machineCode === machine.code)), vendors: vendors ? local.vendors : [], audit: sourceAudit }))
      for (const part of chosen) for (const [type, attachment] of [['PDF', part.drawing], ['STEP', part.step], ['DXF', part.dxf]] as const) {
        if (attachment) form.append(`file:${part.id}:${type}`, await attachmentBlob(attachment), attachment.name)
      }
      setPreview(await previewLegacyMigration(form))
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not review local records.') }
    finally { setBusy(false) }
  }
  const commit = async () => {
    if (!preview?.id) return
    setBusy(true); setError('')
    try { await commitLegacyMigration(preview.id, reason); setDone(true); setPreview(null) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Migration failed.') }
    finally { setBusy(false) }
  }
  const byMachine = [...new Set(local.parts.map((part) => part.machineCode))]
  return <section className="mx-auto max-w-5xl rounded-3xl bg-surface p-6 text-ink shadow-sm sm:p-8">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-widest text-muted">One-time setup</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Review browser records</h1><p className="mt-2 max-w-2xl text-sm text-ink-soft">Select only the prototype records you want copied to the server. The original browser data remains untouched. Simulated emails are excluded.</p></div><Link className="rounded-xl bg-page px-4 py-2 text-sm" to="/admin">Back</Link></div>
    {done && <p className="mt-6 rounded-xl bg-positive-soft p-4 text-positive-ink" role="status">Selected records were migrated. You may return to your workspace.</p>}
    {!available && <p className="mt-6 rounded-xl bg-page p-4 text-ink-soft">This browser has no saved prototype records to migrate.</p>}
    {available && !done && <>
      <div className="mt-6 max-h-80 overflow-auto rounded-2xl bg-page p-4">{byMachine.map((code) => <div key={code} className="mb-5 last:mb-0"><h2 className="mb-2 font-semibold">Machine {code}</h2>{local.parts.filter((part) => part.machineCode === code).map((part: Part) => <label key={part.id} className="flex items-center gap-3 border-b border-line-soft py-2 text-sm"><input type="checkbox" checked={selected.includes(part.id)} onChange={() => toggle(part.id)} /><span className="min-w-32 font-medium">{part.partNo}</span><span>{part.partName}</span><span className="ml-auto text-muted">{part.kind}{part.drawing ? ' · PDF' : ''}{part.step ? ' · STEP' : ''}{part.dxf ? ' · DXF' : ''}</span></label>)}</div>)}</div>
      <div className="mt-4 flex flex-wrap gap-6 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={vendors} onChange={(event) => { setVendors(event.target.checked); setPreview(null) }} /> Include vendor contacts</label><label className="flex items-center gap-2"><input type="checkbox" checked={history} onChange={(event) => { setHistory(event.target.checked); setPreview(null) }} /> Include selected parts’ legacy history</label></div>
      <button type="button" className="mt-5 rounded-xl bg-accent px-5 py-2.5 font-semibold text-white disabled:opacity-50" disabled={!chosen.length || busy} onClick={() => void prepare()}>{busy ? 'Checking…' : `Review ${chosen.length} selected parts`}</button>
      {preview && <div className="mt-6 rounded-2xl bg-page p-5"><h2 className="font-semibold">Server review</h2><p className="mt-2 text-sm text-ink-soft">{preview.summary.parts} parts · {preview.summary.files} files · {preview.summary.vendors} vendors · {preview.summary.legacyEvents} legacy history entries</p>{preview.issues.length ? <div className="mt-3 text-sm text-danger-ink" role="alert">{preview.issues.map((issue, index) => <p key={index}>{issue}</p>)}</div> : <div className="mt-4 flex flex-wrap items-end gap-3"><label className="flex-1 text-sm">Reason for migration<input className="mt-2 block w-full rounded-xl bg-surface px-3 py-2 outline outline-1 outline-line" value={reason} onChange={(event) => setReason(event.target.value)} /></label><button type="button" className="rounded-xl bg-accent px-5 py-2.5 font-semibold text-white disabled:opacity-50" disabled={!reason.trim() || busy} onClick={() => void commit()}>Commit migration</button></div>}</div>}
    </>}
    {error && <p className="mt-4 rounded-xl bg-danger-soft p-4 text-danger-ink" role="alert">{error}</p>}
  </section>
}
