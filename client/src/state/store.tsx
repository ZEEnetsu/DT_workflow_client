import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { modelCodeOf } from '../domain/orders'
import { requestId } from '../lib/request-id'
import { directOrderFlow, orderBlocker, unsentVendors, winningQuote } from '../domain/model'
import { reconcileMail, sendBatchMail, sendOrderMail, sendRfqMail } from '../lib/api'
import { useAuth } from './auth'
import { saveServerParts, workflowState } from '../lib/workflow-api'
import type { AppState, BatchMailResponse, DemoUser, MailResponse, Part, Vendor } from '../domain/types'

type Notice = { text: string; kind: 'success' | 'error' } | null
/** A direct order: one vendor and delivery date for all parts, and each part's agreed unit price. */
export interface DirectOrder { vendorCode: string; deliveryDate: string; prices: Record<string, string> }

/** Unsaved sheet edits: part ID → column key → new value. Files stay in memory until saved. */
export type CellValue = string | number | File
export type PatchMap = Record<string, Record<string, CellValue>>
/** Each editable sheet keeps its own unsaved edits. */
export type SheetId = 'Designer' | 'PPC' | 'Quotation'
interface SheetDraft { patches: PatchMap; undo: PatchMap[] }
const emptyDraft = (): SheetDraft => ({ patches: {}, undo: [] })
const emptyDrafts = (): Record<SheetId, SheetDraft> => ({ Designer: emptyDraft(), PPC: emptyDraft(), Quotation: emptyDraft() })
const emptyWorkspace = (): AppState => ({ version: 3, selectedMachineCode: '', machines: [], vendors: [], importedFiles: {}, parts: [], audit: [], emails: [] })
const readStored = (key: string) => { try { return window.localStorage.getItem(key) } catch { return null } }
const store = (key: string, value: string) => { try { window.localStorage.setItem(key, value) } catch { /* Browser storage is optional. */ } }
/** The Designer's view: models as the machines to pick, and the selected model's parts list as the parts. */
const designView = (state: AppState): AppState => ({
  ...state,
  machines: (state.models ?? []).map((model) => ({ code: model.code, name: model.name, status: model.status })),
  parts: state.designParts ?? [],
  selectedMachineCode: state.selectedModelCode ?? '',
})
export const countCells = (patches: PatchMap) => Object.values(patches).reduce((total, row) => total + Object.keys(row).length, 0)

interface DemoContextValue {
  state: AppState
  ready: boolean
  loadError: string | null
  refresh: () => Promise<void>
  notice: Notice
  notify: (kind: 'success' | 'error', text: string) => void
  dismissNotice: () => void
  savePart: (part: Part, reason: string, user: DemoUser) => Promise<boolean>
  saveParts: (parts: Part[], reason: string, notes: Record<string, Record<string, string>>, user: DemoUser) => Promise<boolean>
  /** Emails the RFQ to every chosen vendor that has not had one yet. */
  sendRfqForPart: (partId: string, user: DemoUser) => Promise<boolean>
  /** Emails the purchase order to the winning vendor. */
  sendOrderForPart: (partId: string, user: DemoUser) => Promise<boolean>
  /** Parts with an email in flight. */
  sending: Record<string, 'rfq' | 'order'>
  mailBusy: boolean
  /** The combined send in flight, if any. */
  batchSending: 'rfq' | 'order' | null
  /** Parts whose email was confirmed a moment ago; drives the completion mark. */
  justSent: Record<string, true>
  batchResult: { machineCode: string; kind: 'rfq' | 'order'; response: BatchMailResponse } | null
  /** One combined email per vendor; `onlyPartIds` limits it to those parts. */
  sendAllPending: (kind: 'rfq' | 'order', onlyPartIds?: string[]) => Promise<void>
  /** Saves the parts as a direct order to one vendor, then emails one combined PO. Throws when nothing was saved. */
  directOrder: (partIds: string[], order: DirectOrder) => Promise<void>
  reconcileDelivery: (id: string, delivery: 'sent' | 'not-sent', messageId?: string) => Promise<void>
  /**
   * Whose parts `state` holds: on the Designer's pages the selected model's one parts list (machines are
   * models, parts are model parts), elsewhere the selected order's copies.
   */
  scope: 'model' | 'order'
  /** Selects within the current scope: a model on the Designer's pages, an order elsewhere. False when the user kept unsaved sheet edits instead of switching. */
  selectMachine: (code: string) => boolean
  selectModel: (code: string) => boolean
  selectOrder: (code: string) => boolean
  drafts: Record<SheetId, SheetDraft>
  setPatches: (sheet: SheetId, patches: PatchMap) => void
  undoPatches: (sheet: SheetId) => void
  clearPatches: (sheet: SheetId) => void
}

const DemoContext = createContext<DemoContextValue | null>(null)

export function DemoProvider({ children, initialState, initialReady = false }: { children: ReactNode; initialState?: AppState; initialReady?: boolean }) {
  const auth = useAuth()
  const location = useLocation()
  const [state, setState] = useState<AppState>(initialState ?? emptyWorkspace)
  const [ready, setReady] = useState(initialReady)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [drafts, setDrafts] = useState(emptyDrafts)
  const [sending, setSending] = useState<Record<string, 'rfq' | 'order'>>({})
  const [mailBusy, setMailBusy] = useState(false)
  const [batchResult, setBatchResult] = useState<DemoContextValue['batchResult']>(null)
  const [batchSending, setBatchSending] = useState<DemoContextValue['batchSending']>(null)
  const [justSent, setJustSent] = useState<Record<string, true>>({})
  const mailGate = useRef(false)
  const batchRequests = useRef(new Map<string, { requestId: string; excludedPartIds: string[] }>())
  // Mail replies arrive later; they are recorded against the latest state, not the one at click time.
  const latest = useRef(state)
  latest.current = state
  const unsavedCells = Object.values(drafts).reduce((total, draft) => total + countCells(draft.patches), 0)

  const apply = (remote: AppState) => {
    const preferred = readStored('denso-selected-machine')
    const selectedMachineCode = remote.machines.some((machine) => machine.code === preferred) ? preferred! : remote.selectedMachineCode
    // The Designer keeps its own model; it starts on the selected order's model.
    const models = remote.models ?? []
    const preferredModel = readStored('denso-selected-model')
    const selectedModelCode = [preferredModel, selectedMachineCode && modelCodeOf(selectedMachineCode)].find((code) => code && models.some((model) => model.code === code)) ?? models[0]?.code ?? ''
    setState({ ...remote, selectedMachineCode, selectedModelCode })
  }

  const refresh = async () => {
    try {
      apply(await workflowState())
      setLoadError(null)
      setReady(true)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load the workspace.')
      setReady(false)
      throw error
    }
  }

  useEffect(() => {
    if (auth.status !== 'signed-in') { setReady(false); setLoadError(null); setDrafts(emptyDrafts()); setNotice(null); setSending({}); setBatchResult(null); batchRequests.current.clear(); if (!initialState) setState(emptyWorkspace()); return }
    if (!auth.has('parts:read')) { if (!initialState) setState(emptyWorkspace()); setReady(true); return }
    let live = true
    workflowState().then((remote) => {
      if (!live) return
      apply(remote)
      setLoadError(null)
      setReady(true)
    }).catch((error) => { if (live) { setLoadError(error instanceof Error ? error.message : 'Could not load the workspace.'); setReady(false) } })
    return () => { live = false }
  }, [auth.status, auth.profile?.user.id])

  // Other people's saves (a Designer import, a PPC update) appear when this window regains focus and every
  // 30 seconds. A window with unsaved sheet edits or an email in flight keeps its data until that finishes.
  const busy = useRef(false)
  busy.current = unsavedCells > 0 || mailBusy || Object.keys(sending).length > 0
  useEffect(() => {
    if (auth.status !== 'signed-in' || !ready || !auth.has('parts:read')) return
    const sync = () => {
      if (document.visibilityState !== 'visible' || busy.current) return
      workflowState().then((remote) => { if (!busy.current) apply(remote) }).catch(() => undefined)
    }
    const timer = window.setInterval(sync, 30_000)
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [auth.status, ready])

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

  const savePart = async (part: Part, reason: string, user: DemoUser) => {
    try {
      await saveServerParts(user.role === 'Designer' ? 'Designer' : 'PPC', [part], reason)
      await refresh()
      setNotice({ kind: 'success', text: 'Changes saved with a history entry.' })
      return true
    } catch (error) {
      fail(error, 'Could not save this row.')
      return false
    }
  }

  const saveParts = async (parts: Part[], reason: string, _notes: Record<string, Record<string, string>>, user: DemoUser) => {
    try {
      await saveServerParts(user.role === 'Designer' ? 'Designer' : 'PPC', parts, reason)
      await refresh()
      return true
    } catch (error) {
      fail(error, 'Could not save these changes.')
      return false
    }
  }

  const markSent = (partIds: string[]) => {
    if (!partIds.length) return
    setJustSent((current) => ({ ...current, ...Object.fromEntries(partIds.map((id) => [id, true as const])) }))
    window.setTimeout(() => setJustSent((current) => {
      const next = { ...current }
      for (const id of partIds) delete next[id]
      return next
    }), 1600)
  }

  const track = (partId: string, kind: 'rfq' | 'order' | null) => setSending((current) => {
    const next = { ...current }
    if (kind) next[partId] = kind
    else delete next[partId]
    return next
  })

  const failures = (response: MailResponse) => response.results.filter((result) => !result.ok)
    .map((result) => `${state.vendors.find((vendor) => vendor.code === result.vendorCode)?.name ?? result.vendorCode}: ${result.error}`)

  const sendRfqForPart = async (partId: string, user: DemoUser) => {
    const part = latest.current.parts.find((item) => item.id === partId)
    const flow = part?.ppc.vendor
    if (!part || !flow || mailGate.current || sending[partId]) return false
    if (Object.values(drafts).some((draft) => draft.patches[partId])) { fail(null, 'Save this part before sending.'); return false }
    const recipients = unsentVendors(flow).map((code) => latest.current.vendors.find((vendor) => vendor.code === code)).filter((vendor): vendor is Vendor => !!vendor)
    if (!recipients.length) { fail(null, 'Every chosen vendor has already received the RFQ.'); return false }
    const deleted = recipients.find((vendor) => vendor.deletedAt)
    if (deleted) { fail(null, `${deleted.name} was deleted from the vendor directory. Choose another vendor.`); return false }
    const missing = recipients.find((vendor) => !vendor.email)
    if (missing) { fail(null, `${missing.name} has no email address. Add it in the Vendor directory.`); return false }
    mailGate.current = true; setMailBusy(true)
    track(partId, 'rfq')
    try {
      const response = await sendRfqMail(part, recipients, user)
      const sent = response.results.filter((result) => result.ok).length
      if (sent) { await refresh(); markSent([partId]) }
      const problems = failures(response)
      const invited = response.results.some((result) => result.invited) ? ' Drive emailed an access invite to vendors without a Google account.' : ''
      const where = response.mode === 'simulated' ? ' (simulated sent; no external delivery)' : response.mode === 'preview' ? ' (preview: saved in server/outbox, not delivered)' : response.redirectedTo ? ` (test: delivered to ${response.redirectedTo}, not the vendors)` : ''
      if (!sent) fail(null, `RFQ not sent. ${problems.join('; ')}`)
      else setNotice({ kind: problems.length ? 'error' : 'success', text: `RFQ emailed to ${sent} of ${recipients.length} ${recipients.length === 1 ? 'vendor' : 'vendors'} for ${part.partNo}${where}.${problems.length ? ` Not sent: ${problems.join('; ')}.` : ''}${invited}` })
      return sent > 0
    } catch (error) {
      fail(error, 'Could not send the RFQ.')
      return false
    } finally {
      track(partId, null)
      mailGate.current = false; setMailBusy(false)
    }
  }

  const sendOrderForPart = async (partId: string, _user: DemoUser) => {
    const part = latest.current.parts.find((item) => item.id === partId)
    if (!part || mailGate.current || sending[partId]) return false
    if (Object.values(drafts).some((draft) => draft.patches[partId])) { fail(null, 'Save this part before sending.'); return false }
    const blocker = orderBlocker(part)
    if (blocker) { fail(null, blocker); return false }
    const quote = winningQuote(part.ppc.vendor!)!
    const vendor = latest.current.vendors.find((item) => item.code === quote.vendorCode)
    if (vendor?.deletedAt) { fail(null, `${vendor.name} was deleted from the vendor directory.`); return false }
    if (!vendor?.email) { fail(null, `${vendor?.name ?? quote.vendorCode} has no email address. Add it in the Vendor directory.`); return false }
    mailGate.current = true; setMailBusy(true)
    track(partId, 'order')
    try {
      const response = await sendOrderMail(part)
      if (!response.results.some((result) => result.ok)) { fail(null, `Order not sent. ${failures(response).join('; ')}`); return false }
      await refresh()
      markSent([partId])
      setNotice({ kind: 'success', text: `Purchase order ${response.poNumber ?? ''} for ${part.partNo} emailed to ${vendor.name}${response.mode === 'preview' ? ' (preview: saved in server/outbox, not delivered)' : response.redirectedTo ? ` (test: delivered to ${response.redirectedTo}, not the vendor)` : ''}.` })
      return true
    } catch (error) {
      fail(error, 'Could not send the order.')
      return false
    } finally {
      track(partId, null)
      mailGate.current = false; setMailBusy(false)
    }
  }

  const sendAllPending = async (kind: 'rfq' | 'order', onlyPartIds?: string[]) => {
    if (mailGate.current) return
    const machineCode = latest.current.selectedMachineCode
    const key = `${machineCode}:${kind}${onlyPartIds?.length ? `:${[...onlyPartIds].sort().join(',')}` : ''}`
    // Keep the request identity after a transport error: retry asks the server for the same dispatches.
    let request = batchRequests.current.get(key)
    mailGate.current = true; setMailBusy(true); setBatchSending(kind); setNotice(null)
    try {
      request ??= { requestId: requestId(), excludedPartIds: [...new Set(Object.values(drafts).flatMap((draft) => Object.keys(draft.patches)))] }
      batchRequests.current.set(key, request)
      const response = await sendBatchMail(kind, machineCode, request.requestId, request.excludedPartIds, onlyPartIds)
      batchRequests.current.delete(key)
      setBatchResult({ machineCode, kind, response })
      const sent = response.results.filter((result) => result.ok).length
      setNotice({ kind: response.results.some((result) => !result.ok) ? 'error' : 'success', text: sent ? `${sent} vendor email${sent === 1 ? '' : 's'} ${response.mode === 'simulated' ? 'simulated sent' : 'sent'}. See the result above the sheet.` : 'No emails sent. See skipped parts or vendor failures above the sheet.' })
      await refresh()
      markSent(response.results.filter((result) => result.ok).flatMap((result) => result.partIds))
    } catch (error) { fail(error, 'Could not complete the combined send. Retry to retrieve its saved outcome.') }
    finally { mailGate.current = false; setMailBusy(false); setBatchSending(null) }
  }

  const directOrder = async (partIds: string[], order: DirectOrder) => {
    if (mailGate.current) throw new Error('Emails are being sent. Try again in a moment.')
    const current = latest.current
    const vendor = current.vendors.find((item) => item.code === order.vendorCode)
    if (!vendor || vendor.deletedAt) throw new Error('Choose an active vendor.')
    if (!vendor.email) throw new Error(`${vendor.name} has no email address. The Director can add it in the Vendor directory.`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(order.deliveryDate)) throw new Error('Choose the delivery date.')
    const parts = partIds.map((id) => current.parts.find((part) => part.id === id))
    if (!parts.length || parts.some((part) => !part || part.ppc.route !== 'Vendor' || !part.ppc.vendor || part.ppc.vendor.orderSentAt || !part.drawing)) throw new Error('Some parts can no longer be ordered. Refresh the page.')
    for (const part of parts) {
      const price = order.prices[part!.id]?.trim() ?? ''
      if (!price || !(Number(price) >= 0)) throw new Error(`Enter the unit price for ${part!.partNo}.`)
    }
    if (parts.some((part) => Object.values(drafts).some((draft) => draft.patches[part!.id]))) throw new Error('Save or discard the open sheet edits on these parts first.')
    const updated = parts.map((part) => ({ ...part!, ppc: { ...part!.ppc, vendor: directOrderFlow(part!.ppc.vendor!, vendor.code, order.prices[part!.id].trim(), order.deliveryDate) } }))
    await saveServerParts('Quotation', updated, '')
    await refresh()
    // Saved and ready to order: a failed email can be retried from the Order page.
    await sendAllPending('order', partIds)
  }

  const reconcileDelivery = async (id: string, delivery: 'sent' | 'not-sent', messageId?: string) => {
    if (mailGate.current) return
    mailGate.current = true; setMailBusy(true)
    try {
      const outcome = await reconcileMail(id, delivery, messageId)
      setBatchResult((current) => current && { ...current, response: { ...current.response, results: current.response.results.map((result) => result.dispatchId === id ? outcome : result) } })
      await refresh()
    } catch (error) { fail(error, 'Could not record the mailbox review.') }
    finally { mailGate.current = false; setMailBusy(false) }
  }

  // Switching discards only the edits of that scope: a model's Designer sheet, or an order's PPC sheets.
  const confirmDiscard = (sheets: SheetId[], what: string) => {
    const cells = sheets.reduce((total, sheet) => total + countCells(drafts[sheet].patches), 0)
    if (cells && !window.confirm(`Discard ${cells} unsaved sheet ${cells === 1 ? 'change' : 'changes'} and switch ${what}?`)) return false
    setDrafts((current) => ({ ...current, ...Object.fromEntries(sheets.map((sheet) => [sheet, emptyDraft()])) }))
    return true
  }
  const selectOrder = (code: string) => {
    if (state.selectedMachineCode === code) return true
    if (!confirmDiscard(['PPC', 'Quotation'], 'order')) return false
    store('denso-selected-machine', code)
    setState((current) => ({ ...current, selectedMachineCode: code }))
    return true
  }
  const selectModel = (code: string) => {
    if (state.selectedModelCode === code) return true
    if (!confirmDiscard(['Designer'], 'model')) return false
    store('denso-selected-model', code)
    setState((current) => ({ ...current, selectedModelCode: code }))
    return true
  }
  const scope = location.pathname.startsWith('/designer') && state.models ? 'model' : 'order'
  const designState = useMemo(() => designView(state), [state])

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
    state: scope === 'model' ? designState : state, ready, loadError, refresh, notice, notify: (kind, text) => setNotice({ kind, text }), dismissNotice: () => setNotice(null),
    savePart, saveParts, sendRfqForPart, sendOrderForPart, sendAllPending, directOrder, reconcileDelivery, mailBusy, batchSending, justSent, batchResult, sending,
    scope, selectMachine: scope === 'model' ? selectModel : selectOrder, selectModel, selectOrder,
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
