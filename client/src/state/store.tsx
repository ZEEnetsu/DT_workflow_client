import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createSeedState, seedParts } from '../data/demo'
import { commitPart, commitParts, orderBlocker, purchaseOrderNumber, recordOrderEmail, recordRfqEmails, unsentVendors, winningQuote } from '../domain/model'
import { sendOrderMail, sendRfqMail } from '../lib/api'
import { clearState, loadState, persistState } from '../lib/storage'
import type { AppState, DemoUser, MailResponse, Part, PartKind, Vendor } from '../domain/types'

type Notice = { text: string; kind: 'success' | 'error' } | null

/** Unsaved sheet edits: part ID → column key → new value. Files stay in memory until saved. */
export type CellValue = string | number | File
export type PatchMap = Record<string, Record<string, CellValue>>
/** Each editable sheet keeps its own unsaved edits. */
export type SheetId = 'Designer' | 'PPC' | 'Quotation'
interface SheetDraft { patches: PatchMap; undo: PatchMap[] }
const emptyDraft = (): SheetDraft => ({ patches: {}, undo: [] })
const emptyDrafts = (): Record<SheetId, SheetDraft> => ({ Designer: emptyDraft(), PPC: emptyDraft(), Quotation: emptyDraft() })
export const countCells = (patches: PatchMap) => Object.values(patches).reduce((total, row) => total + Object.keys(row).length, 0)

interface DemoContextValue {
  state: AppState
  notice: Notice
  notify: (kind: 'success' | 'error', text: string) => void
  dismissNotice: () => void
  savePart: (part: Part, reason: string, user: DemoUser) => boolean
  saveParts: (parts: Part[], reason: string, notes: Record<string, Record<string, string>>, user: DemoUser) => boolean
  /** Emails the RFQ to every chosen vendor that has not had one yet. */
  sendRfqForPart: (partId: string, user: DemoUser) => Promise<boolean>
  /** Emails the purchase order to the winning vendor. */
  sendOrderForPart: (partId: string, user: DemoUser) => Promise<boolean>
  /** Parts with an email in flight. */
  sending: Record<string, 'rfq' | 'order'>
  updateVendor: (code: string, patch: Pick<Vendor, 'email' | 'phone'>) => boolean
  importDemoList: (kind: PartKind, filename: string, user: DemoUser) => void
  selectMachine: (code: string) => void
  resetDemo: () => void
  drafts: Record<SheetId, SheetDraft>
  setPatches: (sheet: SheetId, patches: PatchMap) => void
  undoPatches: (sheet: SheetId) => void
  clearPatches: (sheet: SheetId) => void
}

const DemoContext = createContext<DemoContextValue | null>(null)

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(loadState)
  const [notice, setNotice] = useState<Notice>(null)
  const [drafts, setDrafts] = useState(emptyDrafts)
  const [sending, setSending] = useState<Record<string, 'rfq' | 'order'>>({})
  // Mail replies arrive later; they are recorded against the latest state, not the one at click time.
  const latest = useRef(state)
  latest.current = state
  const unsavedCells = Object.values(drafts).reduce((total, draft) => total + countCells(draft.patches), 0)

  useEffect(() => {
    try {
      persistState(state)
    } catch {
      setNotice({ kind: 'error', text: 'Browser storage is full. Recent changes may not survive a refresh.' })
    }
  }, [state])

  useEffect(() => {
    if (!notice) return
    const timeout = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(timeout)
  }, [notice])

  useEffect(() => {
    if (!unsavedCells) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsavedCells])

  const fail = (error: unknown, fallback: string) => setNotice({ kind: 'error', text: error instanceof Error ? error.message : fallback })

  const savePart = (part: Part, reason: string, user: DemoUser) => {
    try {
      setState(commitPart(state, part, user, reason))
      setNotice({ kind: 'success', text: 'Changes saved with a history entry.' })
      return true
    } catch (error) {
      fail(error, 'Could not save this row.')
      return false
    }
  }

  const saveParts = (parts: Part[], reason: string, notes: Record<string, Record<string, string>>, user: DemoUser) => {
    try {
      setState(commitParts(state, parts, user, reason, { notes }))
      return true
    } catch (error) {
      fail(error, 'Could not save these changes.')
      return false
    }
  }

  const track = (partId: string, kind: 'rfq' | 'order' | null) => setSending((current) => {
    const next = { ...current }
    if (kind) next[partId] = kind
    else delete next[partId]
    return next
  })

  const record = (update: (current: AppState) => AppState) => {
    const next = update(latest.current)
    latest.current = next
    setState(next)
  }

  const failures = (response: MailResponse) => response.results.filter((result) => !result.ok)
    .map((result) => `${state.vendors.find((vendor) => vendor.code === result.vendorCode)?.name ?? result.vendorCode}: ${result.error}`)

  const sendRfqForPart = async (partId: string, user: DemoUser) => {
    const part = latest.current.parts.find((item) => item.id === partId)
    const flow = part?.ppc.vendor
    if (!part || !flow || sending[partId]) return false
    const recipients = unsentVendors(flow).map((code) => latest.current.vendors.find((vendor) => vendor.code === code)).filter((vendor): vendor is Vendor => !!vendor)
    if (!recipients.length) { fail(null, 'Every chosen vendor has already received the RFQ.'); return false }
    const missing = recipients.find((vendor) => !vendor.email)
    if (missing) { fail(null, `${missing.name} has no email address. Add it in the Vendor directory.`); return false }
    track(partId, 'rfq')
    try {
      const response = await sendRfqMail(part, recipients, user)
      const sent = response.results.filter((result) => result.ok).length
      if (sent) record((current) => recordRfqEmails(current, partId, user, response))
      const problems = failures(response)
      const invited = response.results.some((result) => result.invited) ? ' Drive emailed an access invite to vendors without a Google account.' : ''
      const where = response.mode === 'preview' ? ' (preview: saved in server/outbox, not delivered)' : ''
      if (!sent) fail(null, `RFQ not sent. ${problems.join('; ')}`)
      else setNotice({ kind: problems.length ? 'error' : 'success', text: `RFQ emailed to ${sent} of ${recipients.length} ${recipients.length === 1 ? 'vendor' : 'vendors'} for ${part.partNo}${where}.${problems.length ? ` Not sent: ${problems.join('; ')}.` : ''}${invited}` })
      return sent > 0
    } catch (error) {
      fail(error, 'Could not send the RFQ.')
      return false
    } finally {
      track(partId, null)
    }
  }

  const sendOrderForPart = async (partId: string, user: DemoUser) => {
    const part = latest.current.parts.find((item) => item.id === partId)
    if (!part || sending[partId]) return false
    const blocker = orderBlocker(part)
    if (blocker) { fail(null, blocker); return false }
    const quote = winningQuote(part.ppc.vendor!)!
    const vendor = latest.current.vendors.find((item) => item.code === quote.vendorCode)
    if (!vendor?.email) { fail(null, `${vendor?.name ?? quote.vendorCode} has no email address. Add it in the Vendor directory.`); return false }
    track(partId, 'order')
    try {
      const response = await sendOrderMail(part, vendor, user, { poNumber: purchaseOrderNumber(part), price: quote.price, expectedDate: quote.expectedDate })
      if (!response.results.some((result) => result.ok)) { fail(null, `Order not sent. ${failures(response).join('; ')}`); return false }
      record((current) => recordOrderEmail(current, partId, user, response))
      setNotice({ kind: 'success', text: `Purchase order for ${part.partNo} emailed to ${vendor.name}${response.mode === 'preview' ? ' (preview: saved in server/outbox, not delivered)' : ''}.` })
      return true
    } catch (error) {
      fail(error, 'Could not send the order.')
      return false
    } finally {
      track(partId, null)
    }
  }

  const updateVendor = (code: string, patch: Pick<Vendor, 'email' | 'phone'>) => {
    const email = patch.email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { fail(null, 'Enter a valid email address.'); return false }
    record((current) => ({ ...current, vendors: current.vendors.map((vendor) => vendor.code === code ? { ...vendor, email, phone: patch.phone.trim() } : vendor) }))
    setNotice({ kind: 'success', text: 'Vendor contact saved. New emails go to the updated address.' })
    return true
  }

  const importDemoList = (kind: PartKind, filename: string, user: DemoUser) => {
    const stamp = Date.now()
    const batchId = `import-${stamp}`
    const machineCode = state.selectedMachineCode
    const sampleRows = seedParts().filter((part) => part.kind === kind && part.machineCode === machineCode).slice(0, 3).map((part, index) => {
      const assembly = part.partNo.split('-')[1]
      const sameAssembly = state.parts.filter((existing) => existing.machineCode === machineCode && existing.partNo.startsWith(`${machineCode}-${assembly}-`))
      const last = Math.max(0, ...sameAssembly.map((existing) => Number(existing.partNo.split('-')[2]) || 0))
      return {
        ...part,
        id: `demo-import-${stamp}-${index}`,
        partNo: `${machineCode}-${assembly}-${String(last + index + 1).padStart(3, '0')}`,
        drawing: undefined,
        step: undefined,
        ppc: { route: 'Unassigned' as const },
      }
    })
    setState({
      ...state,
      importedFiles: { ...state.importedFiles, [machineCode]: { ...state.importedFiles[machineCode], [kind]: filename } },
      parts: [...state.parts, ...sampleRows],
      audit: [
        ...sampleRows.map((part) => ({
          id: crypto.randomUUID(), batchId, partId: part.id, actor: user.name, role: user.role,
          at: new Date().toISOString(), reason: `Simulated ${kind} list upload: ${filename}`,
          changes: [{ field: 'Imported row', before: '—', after: part.partNo }],
        })),
        ...state.audit,
      ],
    })
    setNotice({ kind: 'success', text: `Three sample ${kind} rows added. The workbook was not parsed.` })
  }

  const resetDemo = () => {
    clearState()
    setDrafts(emptyDrafts())
    setState(createSeedState())
    setNotice({ kind: 'success', text: 'Local data restored to its starting state.' })
  }

  const selectMachine = (code: string) => {
    if (state.selectedMachineCode === code) return
    if (unsavedCells && !window.confirm(`Discard ${unsavedCells} unsaved sheet ${unsavedCells === 1 ? 'change' : 'changes'} and switch machine?`)) return
    setDrafts(emptyDrafts())
    setState({ ...state, selectedMachineCode: code })
  }

  const setPatches = (sheet: SheetId, patches: PatchMap) => setDrafts((current) => ({
    ...current, [sheet]: { patches, undo: [...current[sheet].undo, current[sheet].patches].slice(-100) },
  }))
  const undoPatches = (sheet: SheetId) => setDrafts((current) => {
    const undo = current[sheet].undo
    if (!undo.length) return current
    return { ...current, [sheet]: { patches: undo[undo.length - 1], undo: undo.slice(0, -1) } }
  })
  const clearPatches = (sheet: SheetId) => setDrafts((current) => ({ ...current, [sheet]: emptyDraft() }))

  return <DemoContext.Provider value={{
    state, notice, notify: (kind, text) => setNotice({ kind, text }), dismissNotice: () => setNotice(null),
    savePart, saveParts, sendRfqForPart, sendOrderForPart, sending, updateVendor, importDemoList, selectMachine, resetDemo,
    drafts, setPatches, undoPatches, clearPatches,
  }}>
    {children}
  </DemoContext.Provider>
}

export function useDemo() {
  const context = useContext(DemoContext)
  if (!context) throw new Error('DemoProvider is missing.')
  return context
}
