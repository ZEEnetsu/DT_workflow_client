import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { modelCodeOf } from '../domain/orders'
import { requestId } from '../lib/request-id'
import { directOrderFlow, orderBlocker, orderQuantity, unsentVendors, winningQuote } from '../domain/model'
import { dueDayIssue, emailIssue, moneyIssue } from '../domain/input-rules'
import { deliveryNote, reconcileMail, sendBatchMail, sendOrderMail, sendRfqMail, type RowMailResponse } from '../lib/api'
import { useAuth } from './auth'
import { messageKey } from '../shared/components/message-storage'
import { saveServerParts, workflowState } from '../lib/workflow-api'
import { createLoadedAt, type LoadedAt } from '../shared/hooks/loaded-at'
import type { AppState, BatchMailResponse, DemoUser, Part, Vendor } from '../domain/types'
import type { VendorMailTerms } from '../domain/vendor-terms'
type TermsByVendor = Record<string, VendorMailTerms>

type Notice = { text: string; kind: 'success' | 'error' } | null
/** A message at the bottom of the window; several can show at once. */
export interface NoticeItem { id: string; text: string; kind: 'success' | 'error' }
const MAX_NOTICES = 3
let noticeCount = 0
const noticeId = () => `notice-${++noticeCount}`
/** A new message goes last; the same message again moves there instead of showing twice; only the newest three stay. */
export const pushNotice = (list: readonly NoticeItem[], next: { text: string; kind: NoticeItem['kind'] }): NoticeItem[] =>
  [...list.filter((item) => item.text !== next.text || item.kind !== next.kind), { id: noticeId(), text: next.text, kind: next.kind }].slice(-MAX_NOTICES)
/** Messages kept in the tab: today a list, earlier a single message. */
const storedNotices = (raw: string): NoticeItem[] => {
  const value: unknown = JSON.parse(raw)
  const items = (Array.isArray(value) ? value : [value]).filter((item): item is { text: string; kind: NoticeItem['kind'] } => !!item && typeof item.text === 'string' && (item.kind === 'success' || item.kind === 'error'))
  return items.reduce<NoticeItem[]>((list, item) => pushNotice(list, item), [])
}
/** A direct order: one vendor and delivery date for all parts, and each part's agreed unit price. */
/** `quantities`: pieces per part for this PO (blank or missing: everything still to order). */
export interface DirectOrder { vendorCode: string; deliveryDate: string; prices: Record<string, string>; quantities?: Record<string, string>; termsByVendor?: TermsByVendor }
/** The direct order was saved, but its purchase order did not go out: it waits to be sent again. */
export class OrderNotSent extends Error {}

/** Unsaved sheet edits: part ID → column key → new value. Files stay in memory until saved. */
export type CellValue = string | number | File
export type PatchMap = Record<string, Record<string, CellValue>>
type SavedCell = { partId: string; key: string }
/** Each editable sheet keeps its own unsaved edits. */
export type SheetId = 'Designer' | 'PPC' | 'Quotation' | 'Operations'
interface SheetDraft { patches: PatchMap; undo: PatchMap[] }
const emptyDraft = (): SheetDraft => ({ patches: {}, undo: [] })
const emptyDrafts = (): Record<SheetId, SheetDraft> => ({ Designer: emptyDraft(), PPC: emptyDraft(), Quotation: emptyDraft(), Operations: emptyDraft() })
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
  /** When `state` was last fetched, also when nothing in it was new. */
  loadedAt: LoadedAt
  refresh: () => Promise<void>
  /** The newest message, or null. */
  notice: Notice
  /** Every message showing, oldest first. */
  notices: NoticeItem[]
  notify: (kind: 'success' | 'error', text: string) => void
  /** Closes one message; without an id, the newest. */
  dismissNotice: (id?: string) => void
  dismissBatchResult: () => void
  savePart: (part: Part, reason: string, user: DemoUser) => Promise<boolean>
  /** `saved` names files this Save all already stored before the parts; a failed save then reloads and says so. */
  saveParts: (parts: Part[], reason: string, user: DemoUser, saved?: string) => Promise<boolean>
  /** Emails the RFQ to every chosen vendor that has not had one yet. */
  sendRfqForPart: (partId: string, user: DemoUser, termsByVendor?: TermsByVendor) => Promise<boolean>
  /** Emails the purchase order to the winning vendor. */
  sendOrderForPart: (partId: string, user: DemoUser, termsByVendor?: TermsByVendor) => Promise<boolean>
  /** Parts with an email in flight. */
  sending: Record<string, 'rfq' | 'order'>
  mailBusy: boolean
  /** The combined send in flight, if any. */
  batchSending: 'rfq' | 'order' | null
  /** Parts whose email was confirmed a moment ago; drives the completion mark. */
  justSent: Record<string, true>
  batchResult: { machineCode: string; kind: 'rfq' | 'order'; response: BatchMailResponse } | null
  /** One combined email per vendor; `onlyPartIds` limits it to those parts. */
  sendAllPending: (kind: 'rfq' | 'order', onlyPartIds?: string[], termsByVendor?: TermsByVendor) => Promise<void>
  /** Saves the parts as a direct order to one vendor, then emails one combined PO. Throws when nothing was saved, and OrderNotSent when the order was saved but its email did not go out. */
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
  /** Already stored files also leave undo snapshots, so Undo cannot upload them twice. */
  setPatches: (sheet: SheetId, patches: PatchMap, saved?: readonly SavedCell[]) => void
  undoPatches: (sheet: SheetId) => void
  clearPatches: (sheet: SheetId) => void
  /** Shows a batch's machinist plan as the server just saved it, before the next sync brings the rest. */
}

const DemoContext = createContext<DemoContextValue | null>(null)

export function DemoProvider({ children, initialState, initialReady = false }: { children: ReactNode; initialState?: AppState; initialReady?: boolean }) {
  const auth = useAuth()
  const location = useLocation()
  const [state, setState] = useState<AppState>(initialState ?? emptyWorkspace)
  const [ready, setReady] = useState(initialReady)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [loadedAt] = useState(createLoadedAt)
  const [notices, setNotices] = useState<NoticeItem[]>([])
  const addNotice = (next: NonNullable<Notice>) => setNotices((list) => pushNotice(list, next))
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

  // The last workspace applied, as JSON: a background sync that brings nothing new leaves the page alone.
  const seen = useRef('')
  const apply = (remote: AppState) => {
    seen.current = JSON.stringify(remote)
    loadedAt.touch()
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
    if (auth.status !== 'signed-in') { setReady(false); setLoadError(null); setDrafts(emptyDrafts()); setNotices([]); setSending({}); setBatchResult(null); batchRequests.current.clear(); if (!initialState) setState(emptyWorkspace()); return }
    setDrafts(emptyDrafts())
    setReady(false)
    if (!auth.has('parts:read')) { if (!initialState) setState(emptyWorkspace()); setReady(true); return }
    let live = true
    workflowState().then((remote) => {
      if (!live) return
      apply(remote)
      setLoadError(null)
      setReady(true)
    }).catch((error) => { if (live) { setLoadError(error instanceof Error ? error.message : 'Could not load the workspace.'); setReady(false) } })
    return () => { live = false }
  }, [auth.status, auth.profile?.user.id, auth.profile?.activeRole])

  // Other people's saves (a Designer import, a PPC update) appear when this window regains focus and every
  // 30 seconds. A window with unsaved sheet edits or an email in flight keeps its data until that finishes.
  // Focus and visibilitychange fire together when switching windows, so a sync just started is not repeated,
  // and an unchanged workspace does not re-render the whole sheet.
  const busy = useRef(false)
  busy.current = unsavedCells > 0 || mailBusy || Object.keys(sending).length > 0
  useEffect(() => {
    if (auth.status !== 'signed-in' || !ready || !auth.has('parts:read')) return
    let last = 0
    const sync = () => {
      if (document.visibilityState !== 'visible' || busy.current || Date.now() - last < 1000) return
      last = Date.now()
      workflowState().then((remote) => { if (busy.current) return; loadedAt.touch(); if (JSON.stringify(remote) !== seen.current) apply(remote) }).catch(() => undefined)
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
    const id = auth.profile?.user.id
    if (!id) return
    try {
      const stored = sessionStorage.getItem(messageKey(id, 'global-toast'))
      if (stored) setNotices(storedNotices(stored))
      const result = sessionStorage.getItem(messageKey(id, 'batch-result'))
      if (result) setBatchResult(JSON.parse(result) as DemoContextValue['batchResult'])
    } catch { /* Tab storage is optional. */ }
  }, [auth.profile?.user.id])
  useEffect(() => {
    const id = auth.profile?.user.id
    if (!id) return
    try {
      if (notices.length) sessionStorage.setItem(messageKey(id, 'global-toast'), JSON.stringify(notices.map(({ text, kind }) => ({ text, kind }))))
      else sessionStorage.removeItem(messageKey(id, 'global-toast'))
    } catch { /* Still visible in memory. */ }
  }, [auth.profile?.user.id, notices])
  useEffect(() => {
    const id = auth.profile?.user.id
    if (!id || !batchResult) return
    try { sessionStorage.setItem(messageKey(id, 'batch-result'), JSON.stringify(batchResult)) } catch { /* Still visible in memory. */ }
  }, [auth.profile?.user.id, batchResult])

  useEffect(() => {
    if (!unsavedCells) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsavedCells])

  const fail = (error: unknown, fallback: string) => addNotice({ kind: 'error', text: error instanceof Error ? error.message : fallback })

  const savePart = async (part: Part, reason: string, user: DemoUser) => {
    try {
      await saveServerParts(user.role === 'Designer' ? 'Designer' : 'PPC', [part], reason)
      await refresh()
      addNotice({ kind: 'success', text: 'Changes saved with a history entry.' })
      return true
    } catch (error) {
      fail(error, 'Could not save this row.')
      return false
    }
  }

  const saveParts = async (parts: Part[], reason: string, user: DemoUser, saved = '') => {
    try {
      await saveServerParts(user.role === 'Designer' ? 'Designer' : 'PPC', parts, reason)
      await refresh()
      return true
    } catch (error) {
      // Files uploaded just before stay stored and changed the parts' revisions: reload, and say what was kept.
      if (!saved) { fail(error, 'Could not save these changes.'); return false }
      await refresh().catch(() => undefined)
      addNotice({ kind: 'error', text: `${error instanceof Error ? error.message : 'Could not save these changes.'} Saved: ${saved}. Your other edits are still pending.` })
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

  const vendorName = (code: string) => latest.current.vendors.find((vendor) => vendor.code === code)?.name ?? code
  /** What went wrong per vendor email, in the server's words; an uncertain delivery points to the mailbox review. */
  const failures = (response: BatchMailResponse) => response.results.filter((result) => !result.ok)
    .map((result) => `${vendorName(result.vendorCode)}: ${result.status === 'uncertain' || result.status === 'sending' ? 'delivery uncertain, check the sending mailbox before sending again' : result.error ?? 'not sent'}`)

  // A row's Send keeps its request identity after a lost reply, so retrying it finds the same send on the server.
  const rowRequests = useRef(new Map<string, string>())
  const sendRow = async (partId: string, kind: 'rfq' | 'order', message: (response: RowMailResponse) => NonNullable<Notice>, termsByVendor?: TermsByVendor) => {
    const key = `${kind}:${partId}`
    const id = rowRequests.current.get(key) ?? requestId()
    rowRequests.current.set(key, id)
    mailGate.current = true; setMailBusy(true)
    track(partId, kind)
    try {
      const response = await (kind === 'rfq' ? sendRfqMail : sendOrderMail)(partId, id, termsByVendor)
      rowRequests.current.delete(key)
      const sent = response.results.filter((result) => result.ok)
      // Failed and uncertain emails are listed above the sheet, with the mailbox review where it is needed.
      if (sent.length < response.results.length) setBatchResult({ machineCode: latest.current.selectedMachineCode, kind, response })
      if (sent.length) { await refresh(); markSent(sent.flatMap((result) => result.partIds)) }
      addNotice(message(response))
      return sent.some((result) => result.partIds.includes(partId))
    } catch (error) {
      fail(error, kind === 'rfq' ? 'Could not send the RFQ.' : 'Could not send the order.')
      return false
    } finally {
      track(partId, null)
      mailGate.current = false; setMailBusy(false)
    }
  }

  const sendRfqForPart = async (partId: string, _user: DemoUser, termsByVendor?: TermsByVendor) => {
    const part = latest.current.parts.find((item) => item.id === partId)
    const flow = part?.ppc.vendor
    if (!part || !flow || mailGate.current || sending[partId]) return false
    if (Object.values(drafts).some((draft) => draft.patches[partId])) { fail(null, 'Save this part before sending.'); return false }
    const recipients = unsentVendors(flow).map((code) => latest.current.vendors.find((vendor) => vendor.code === code)).filter((vendor): vendor is Vendor => !!vendor)
    if (!recipients.length) { fail(null, 'Every chosen vendor has already received the RFQ.'); return false }
    const deleted = recipients.find((vendor) => vendor.deletedAt)
    if (deleted) { fail(null, `${deleted.name} was deleted from the vendor directory. Choose another vendor.`); return false }
    const missing = recipients.find((vendor) => !vendor.email?.trim() || emailIssue(vendor.email))
    if (missing) { fail(null, `${missing.name} has no valid email address. The Director can add it in the vendor directory.`); return false }
    return sendRow(partId, 'rfq', (response) => {
      const sent = response.results.filter((result) => result.ok)
      const problems = failures(response)
      if (!sent.length) return { kind: 'error', text: `RFQ not sent for ${part.partNo}. ${problems.join('; ') || 'Nothing was ready to send.'}` }
      return { kind: problems.length ? 'error' : 'success', text: `RFQ emailed to ${sent.length} of ${response.results.length} ${response.results.length === 1 ? 'vendor' : 'vendors'} for ${part.partNo}${deliveryNote(response)}.${problems.length ? ` Not sent: ${problems.join('; ')}.` : ''}` }
    }, termsByVendor)
  }

  const sendOrderForPart = async (partId: string, _user: DemoUser, termsByVendor?: TermsByVendor) => {
    const part = latest.current.parts.find((item) => item.id === partId)
    if (!part || mailGate.current || sending[partId]) return false
    if (Object.values(drafts).some((draft) => draft.patches[partId])) { fail(null, 'Save this part before sending.'); return false }
    const blocker = orderBlocker(part)
    if (blocker) { fail(null, blocker); return false }
    const quote = winningQuote(part.ppc.vendor!)!
    const vendor = latest.current.vendors.find((item) => item.code === quote.vendorCode)
    if (vendor?.deletedAt) { fail(null, `${vendor.name} was deleted from the vendor directory.`); return false }
    if (!vendor?.email?.trim() || emailIssue(vendor.email)) { fail(null, `${vendor?.name ?? quote.vendorCode} has no valid email address. The Director can add it in the vendor directory.`); return false }
    return sendRow(partId, 'order', (response) => {
      const result = response.results.find((item) => item.partIds.includes(partId))
      if (!result?.ok) return { kind: 'error', text: `Order not sent for ${part.partNo}. ${failures(response).join('; ') || 'It is not ready to order.'}` }
      // A retried purchase order goes out whole, with every part it was made for.
      const others = result.partIds.length > 1 ? ` with ${result.partIds.length - 1} more ${result.partIds.length === 2 ? 'part' : 'parts'} on it` : ''
      return { kind: 'success', text: `Purchase order ${result.poNumber ?? ''} for ${part.partNo}${others} emailed to ${vendor.name}${deliveryNote(response)}.` }
    }, termsByVendor)
  }

  /** One combined email per vendor; throws when the server could not be reached or refused the request. */
  const sendCombined = async (kind: 'rfq' | 'order', onlyPartIds?: string[], termsByVendor?: TermsByVendor): Promise<BatchMailResponse> => {
    const machineCode = latest.current.selectedMachineCode
    const key = `${machineCode}:${kind}${onlyPartIds?.length ? `:${[...onlyPartIds].sort().join(',')}` : ''}`
    // Keep the request identity after a transport error: retry asks the server for the same dispatches.
    let request = batchRequests.current.get(key)
    mailGate.current = true; setMailBusy(true); setBatchSending(kind)
    try {
      request ??= { requestId: requestId(), excludedPartIds: [...new Set(Object.values(drafts).flatMap((draft) => Object.keys(draft.patches)))] }
      batchRequests.current.set(key, request)
      const response = await sendBatchMail(kind, machineCode, request.requestId, request.excludedPartIds, onlyPartIds, termsByVendor)
      batchRequests.current.delete(key)
      setBatchResult({ machineCode, kind, response })
      const sent = response.results.filter((result) => result.ok).length
      addNotice({ kind: !sent || response.results.some((result) => !result.ok) || response.skippedPartIds.length ? 'error' : 'success', text: sent ? `${sent} vendor email${sent === 1 ? '' : 's'} sent${deliveryNote(response)}. See the result above the sheet.` : 'No emails sent. Review the skipped part reasons or vendor failures above the sheet.' })
      await refresh()
      markSent(response.results.filter((result) => result.ok).flatMap((result) => result.partIds))
      return response
    } finally { mailGate.current = false; setMailBusy(false); setBatchSending(null) }
  }

  const sendAllPending = async (kind: 'rfq' | 'order', onlyPartIds?: string[], termsByVendor?: TermsByVendor) => {
    if (mailGate.current) return
    try { await sendCombined(kind, onlyPartIds, termsByVendor) } catch (error) { fail(error, 'Could not complete the combined send. Retry to retrieve its saved outcome.'); throw error }
  }

  const directOrder = async (partIds: string[], order: DirectOrder) => {
    if (mailGate.current) throw new Error('Emails are being sent. Try again in a moment.')
    const current = latest.current
    const vendor = current.vendors.find((item) => item.code === order.vendorCode)
    if (!vendor || vendor.deletedAt) throw new Error('Choose an active vendor.')
    if (!vendor.email?.trim() || emailIssue(vendor.email)) throw new Error(`${vendor.name} has no valid email address. The Director can add it in the vendor directory.`)
    const dateProblem = dueDayIssue(order.deliveryDate, 'Delivery date')
    if (dateProblem) throw new Error(dateProblem)
    const parts = partIds.map((id) => current.parts.find((part) => part.id === id))
    if (!parts.length || parts.some((part) => !part || part.ppc.route !== 'Vendor' || !part.ppc.vendor || part.ppc.vendor.orderSentAt || !part.drawing)) throw new Error('Some parts can no longer be ordered. Refresh the page.')
    // A unit price is optional: without one the purchase order lists quantities only.
    for (const part of parts) {
      const price = order.prices[part!.id]?.trim() ?? ''
      const problem = price ? moneyIssue(price, { label: 'Unit price' }) : undefined
      if (problem) throw new Error(`${part!.partNo}: ${problem}`)
    }
    if (parts.some((part) => Object.values(drafts).some((draft) => draft.patches[part!.id]))) throw new Error('Save or discard the open sheet edits on these parts first.')
    // Partial ordering: a quantity other than all still to order travels as the PO quantity.
    const poQtyOf = (part: Part) => {
      const text = order.quantities?.[part.id]?.trim()
      const qty = text ? Number(text) : undefined
      return qty === undefined || qty === orderQuantity(part) ? undefined : qty
    }
    const updated = parts.map((part) => ({ ...part!, ppc: { ...part!.ppc, vendor: { ...directOrderFlow(part!.ppc.vendor!, vendor.code, order.prices[part!.id]?.trim() ?? '', order.deliveryDate), poQty: poQtyOf(part!) } } }))
    // Saving again after a failed email changes nothing, so a retry only sends.
    await saveServerParts('Quotation', updated, '')
    await refresh()
    let response: BatchMailResponse
    try { response = await sendCombined('order', partIds, order.termsByVendor) } catch (error) {
      throw new OrderNotSent(`The direct order to ${vendor.name} is saved, but the purchase order was not sent: ${error instanceof Error ? error.message : 'the mail server could not be reached.'}`)
    }
    const unsent = partIds.filter((id) => !response.results.some((result) => result.ok && result.partIds.includes(id)))
    if (unsent.length) throw new OrderNotSent(`The direct order to ${vendor.name} is saved, but the purchase order was not sent. ${failures(response).join('; ') || 'Its parts were skipped.'}`)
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
    if (!confirmDiscard(['PPC', 'Quotation', 'Operations'], 'order')) return false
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

  const setPatches = (sheet: SheetId, patches: PatchMap, saved?: readonly SavedCell[]) => setDrafts((current) => {
    if (!saved?.length) return { ...current, [sheet]: { patches, undo: [...current[sheet].undo, current[sheet].patches].slice(-100) } }
    // A successful upload is authoritative, even if another file or the text save failed afterwards.
    // Rebase earlier edits on those stored files instead of creating an undo step for save bookkeeping.
    const history = current[sheet].undo.map((snapshot): PatchMap => Object.fromEntries(Object.entries(snapshot).flatMap(([partId, row]) => {
      const kept = Object.fromEntries(Object.entries(row).filter(([key]) => !saved.some((item) => item.partId === partId && item.key === key)))
      return Object.keys(kept).length ? [[partId, kept]] : []
    })))
    const signature = (snapshot: PatchMap) => JSON.stringify(snapshot, (_, value) => value instanceof File ? `file:${value.name}:${value.size}:${value.lastModified}` : value)
    const undo = history.filter((snapshot, index) => signature(snapshot) !== signature(history[index + 1] ?? patches))
    return { ...current, [sheet]: { patches, undo } }
  })
  const undoPatches = (sheet: SheetId) => setDrafts((current) => {
    const undo = current[sheet].undo
    if (!undo.length) return current
    return { ...current, [sheet]: { patches: undo[undo.length - 1], undo: undo.slice(0, -1) } }
  })
  const clearPatches = (sheet: SheetId) => setDrafts((current) => ({ ...current, [sheet]: emptyDraft() }))

  return <DemoContext.Provider value={{
    state: scope === 'model' ? designState : state, ready, loadError, loadedAt, refresh, notice: notices.at(-1) ?? null, notices, notify: (kind, text) => addNotice({ kind, text }),
    dismissNotice: (id) => setNotices((list) => id ? list.filter((item) => item.id !== id) : list.slice(0, -1)),
    dismissBatchResult: () => { setBatchResult(null); if (auth.profile) try { sessionStorage.removeItem(messageKey(auth.profile.user.id, 'batch-result')) } catch { /* In-memory dismissal still works. */ } },
    savePart, saveParts, sendRfqForPart, sendOrderForPart, sendAllPending, directOrder, reconcileDelivery, mailBusy, batchSending, justSent, batchResult, sending,
    scope, selectMachine: scope === 'model' ? selectModel : selectOrder, selectModel, selectOrder,
    drafts, setPatches, undoPatches, clearPatches,
  }}>
    {children}
  </DemoContext.Provider>
}

const quiet = () => undefined
/**
 * Shows a message at the bottom of the window: good news leaves by itself, a problem stays until closed. Pages that
 * need nothing else from the store use this; outside the app's store (some tests render a page alone) it does nothing.
 */
export function useNotify(): DemoContextValue['notify'] {
  return useContext(DemoContext)?.notify ?? quiet
}

export function useDemo() {
  const context = useContext(DemoContext)
  if (!context) throw new Error('DemoProvider is missing.')
  return context
}
export function useOptionalDemo() { return useContext(DemoContext) }
