import { useEffect, useState } from 'react'
import { Check, Send } from 'lucide-react'
import { useAuth } from '../../state/auth'
import { PageHeading, StatusBadge } from '../../shared/components/ui'
import { Drawer } from '../../shared/components/Drawer'
import { tw } from '../../shared/styles/classes'
import { commitStdImport, getStdOrder, localDateTime, previewStdImport, purchaseAccounts, showDateTime, stdAction, type StdImportPreview, type StdView } from './std-api'
import { StdSheet } from './StdSheet'
import { useStdOrder } from './StdOrderScope'

const localNow = () => localDateTime(new Date().toISOString())
const historyValue = (value: unknown) => value == null ? '—' : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? showDateTime(value) : typeof value === 'object' ? JSON.stringify(value) : String(value)
const field = 'rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink'

export function StdWorkspace() {
  const { has } = useAuth()
  const head = has('std:import')
  const { orders, code } = useStdOrder()
  const [data, setData] = useState<StdView | null>(null)
  const [accounts, setAccounts] = useState<{ id: string; name: string; loginId: string }[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [preview, setPreview] = useState<StdImportPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [stock, setStock] = useState('0')
  const [stockReason, setStockReason] = useState('')
  const [assignee, setAssignee] = useState('')
  const [mode, setMode] = useState<'RFQ' | 'Direct'>('RFQ')
  const [rfqCodes, setRfqCodes] = useState<string[]>([])
  const [chosen, setChosen] = useState('')
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [dates, setDates] = useState<Record<string, string>>({})
  const [revisedAt, setRevisedAt] = useState('')
  const [revisedReason, setRevisedReason] = useState('')
  const [receivedQty, setReceivedQty] = useState('')
  const [receivedAt, setReceivedAt] = useState(localNow)

  const load = async (orderCode = code) => {
    if (!orderCode) return
    setData(await getStdOrder(orderCode))
  }
  useEffect(() => {
    if (!head) return
    const refreshAccounts = () => void purchaseAccounts().then((result) => setAccounts(result.accounts)).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load Purchase accounts.'))
    refreshAccounts()
    window.addEventListener('focus', refreshAccounts)
    const timer = window.setInterval(refreshAccounts, 30_000)
    return () => { window.removeEventListener('focus', refreshAccounts); window.clearInterval(timer) }
  }, [head])
  useEffect(() => { setData(null); setSelectedId(null); setPreview(null); void load(code).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load STD parts.')) }, [code])
  const selected = data?.lines.find((line) => line.id === selectedId)
  const pendingDispatch = data?.dispatches.find((dispatch) => dispatch.lineId === selectedId && (dispatch.status === 'sending' || dispatch.status === 'uncertain'))
  useEffect(() => {
    if (!selected) return
    setStock(String(selected.inStock)); setStockReason(''); setAssignee(selected.assigneeId ?? '')
    setMode(selected.sourcing ?? 'RFQ'); setRfqCodes(selected.rfqVendorCodes ?? []); setChosen(selected.chosenVendorCode ?? '')
    setPrices(Object.fromEntries((selected.quotes ?? []).map((quote) => [quote.vendorCode, quote.price])))
    setDates(Object.fromEntries((selected.quotes ?? []).map((quote) => [quote.vendorCode, localDateTime(quote.expectedAt)])))
    setRevisedAt(localDateTime(selected.revisedExpectedAt ?? selected.expectedAt)); setRevisedReason('')
    setReceivedQty(String(Math.max(0, selected.orderQty - selected.receivedQty))); setReceivedAt(localNow())
  }, [selectedId, selected?.revision])
  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(''); setNotice('')
    try { await action(); await load(); setNotice(success); return true }
    catch (cause) { await load().catch(() => undefined); setError(cause instanceof Error ? cause.message : 'Action failed.'); return false }
    finally { setBusy(false) }
  }
  const importFile = async (file?: File) => {
    if (!file) return
    setBusy(true); setError(''); setNotice(''); setPreview(null)
    try { setPreview(await previewStdImport(code, file)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read BOP LIST.') }
    finally { setBusy(false) }
  }
  const vendorName = (vendorCode?: string) => data?.vendors.find((vendor) => vendor.code === vendorCode)?.name ?? vendorCode ?? '—'
  const vendorOptions = data?.vendors ?? []
  const selectedCodes = mode === 'Direct' ? chosen ? [chosen] : [] : rfqCodes
  const saveSourcing = () => selected && run(() => stdAction(`lines/${selected.id}/sourcing`, 'PUT', {
    revision: selected.revision, sourcing: mode, rfqVendorCodes: mode === 'RFQ' ? rfqCodes : [],
    quotes: selectedCodes.map((vendorCode) => ({ vendorCode, price: prices[vendorCode] ?? '', expectedAt: dates[vendorCode] ?? '' })),
    ...(chosen ? { chosenVendorCode: chosen } : {}),
  }), 'Sourcing saved.')

  return <>
    <PageHeading eyebrow={head ? 'ELECTRICAL HEAD / STD' : 'PURCHASE / STD'} title="Standard parts" />
    {error && <p role="alert" className={`${tw('mail-banner')} mb-4 text-danger-ink`}>{error}</p>}
    {notice && <p role="status" className={`${tw('mail-banner')} mb-4`}>{notice}</p>}
    {!orders.length && <section className={`${tw('surface')} mb-5 p-6 text-sm text-muted`}>{head ? 'No published machine orders yet.' : 'No STD parts have been assigned to this account yet.'}</section>}

    {preview && <section className={`${tw('surface')} mb-5 p-5`} aria-label="STD import review">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Import review · {preview.rows.length} rows</h2><button className={tw('button button-secondary')} onClick={() => setPreview(null)}>Close</button></div>
      {preview.issues.length ? <><p className="mt-2 text-sm text-danger-ink">Correct these cells in the workbook, then upload it again. Nothing was imported.</p><ul className="mt-3 max-h-72 list-disc overflow-y-auto pl-5 text-sm">{preview.issues.map((issue, index) => <li key={`${issue.row}-${issue.column}-${index}`}>Row {issue.row} · {issue.column}: {issue.message}</li>)}</ul></>
        : <><p className="mt-2 text-sm text-muted">Check generated part numbers and shortages before committing. Later workbook columns are ignored.</p><div className="mt-3 max-h-72 overflow-auto"><table className={tw('data-table')}><thead><tr><th>Row</th><th>Part no.</th><th>Assembly</th><th>Description</th><th>REQ QTY/MC</th><th>IN STOCK</th><th>ORDER QTY</th><th>Action</th></tr></thead><tbody>{preview.rows.map((row) => <tr key={row.row}><td>{row.row}</td><td>{row.partNo}</td><td>{row.assemblyName}</td><td>{row.description}</td><td>{row.reqQtyPerMachine}</td><td>{row.inStock}</td><td>{row.orderQty}</td><td>{row.action}</td></tr>)}</tbody></table></div><button className={`${tw('button button-primary')} mt-4`} disabled={busy || !preview.id} onClick={() => void run(async () => { await commitStdImport(preview.id!); setPreview(null) }, 'STD parts imported. Review and approve each order quantity.')}>Commit import</button></>}
    </section>}

    {data && <StdSheet data={data} head={head} accounts={accounts} selectedId={selectedId} onOpen={setSelectedId} onUpload={(file) => void importFile(file)} busy={busy} onAction={run} />}

    {selected && <Drawer label={`STD part ${selected.part.partNo}`} onClose={() => setSelectedId(null)}><section data-row-editor className="min-h-0 flex-1 overflow-y-auto p-5" aria-label={`STD part ${selected.part.partNo}`}>
      <div className="flex items-center justify-between gap-3"><div><p className="text-xs font-semibold text-accent">{head ? 'ELECTRICAL HEAD' : 'PURCHASE'} / PART</p><h2 className="text-xl font-bold">{selected.part.partNo} · {selected.part.description}</h2><p className="text-sm text-muted">{selected.part.assemblyName} · Required {selected.reqQtyPerMachine} per machine · {selected.orderQty} to order</p></div><button className={tw('button button-secondary')} onClick={() => setSelectedId(null)}>Close</button></div>
      {head ? <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div className="grid gap-3"><h3 className="font-bold">Stock and approval</h3><label className="grid gap-1 text-xs font-semibold text-muted">IN STOCK<input className={field} type="number" min="0" value={stock} disabled={!!selected.poSentAt} onChange={(event) => setStock(event.target.value)} /></label><label className="grid gap-1 text-xs font-semibold text-muted">Reason for stock correction<input className={field} value={stockReason} disabled={!!selected.poSentAt} onChange={(event) => setStockReason(event.target.value)} /></label><div className="flex flex-wrap gap-2"><button className={tw('button button-secondary')} disabled={busy || !!selected.poSentAt || Number(stock) === selected.inStock || !stockReason.trim()} onClick={() => void run(() => stdAction(`lines/${selected.id}/stock`, 'PATCH', { revision: selected.revision, inStock: Number(stock), reason: stockReason }), 'Stock corrected. Approve the new shortage.')}>Save stock</button><button className={tw('button button-primary')} disabled={busy || !!selected.approvedAt || !!selected.poSentAt || data?.order.status !== 'Active'} onClick={() => void run(() => stdAction(`lines/${selected.id}/approve`, 'POST', { revision: selected.revision }), 'Order quantity approved.')}><Check size={16} /> Approve {selected.orderQty} to order</button></div></div>
        <div className="grid content-start gap-3"><h3 className="font-bold">Route to Purchase</h3><label className="grid gap-1 text-xs font-semibold text-muted">Responsible person<select className={field} value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">Choose Purchase account</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.loginId}</option>)}</select></label><button className={tw('button button-primary')} disabled={busy || (!selected.approvedAt && !selected.poSentAt) || (!!selected.poSentAt && accounts.some((account) => account.id === selected.assigneeId)) || !assignee || assignee === selected.assigneeId || data?.order.status !== 'Active'} onClick={() => void run(() => stdAction(`lines/${selected.id}/assign`, 'POST', { revision: selected.revision, purchaseUserId: assignee }), 'Part routed to Purchase.')}>Assign part</button><p className="text-xs text-muted">Each assigned Purchase account sees only its own parts.</p></div>
      </div> : <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div className="grid gap-3"><h3 className="font-bold">Quotation and purchase order</h3>
          {selected.orderQty === 0 ? <StatusBadge tone="green">Already in stock · no PO</StatusBadge> : <>
          <label className="grid gap-1 text-xs font-semibold text-muted">Sourcing<select className={field} value={mode} disabled={!!selected.poSentAt} onChange={(event) => { setMode(event.target.value as 'RFQ' | 'Direct'); setChosen('') }}><option value="RFQ">Get quotations</option><option value="Direct">Direct order</option></select></label>
          {mode === 'RFQ' ? <div className="grid gap-2"><span className="text-xs font-semibold text-muted">RFQ vendors (up to five)</span>{vendorOptions.map((vendor) => <label key={vendor.code} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={rfqCodes.includes(vendor.code)} disabled={!!selected.poSentAt || !rfqCodes.includes(vendor.code) && rfqCodes.length >= 5} onChange={(event) => { setRfqCodes(event.target.checked ? [...rfqCodes, vendor.code] : rfqCodes.filter((code) => code !== vendor.code)); if (!event.target.checked && chosen === vendor.code) setChosen('') }} />{vendor.name}</label>)}<label className="grid gap-1 text-xs font-semibold text-muted">Winning vendor<select className={field} value={chosen} disabled={!!selected.poSentAt} onChange={(event) => setChosen(event.target.value)}><option value="">Choose after RFQ replies</option>{rfqCodes.filter((vendorCode) => selected.rfqSentTo?.[vendorCode]).map((vendorCode) => <option key={vendorCode} value={vendorCode}>{vendorName(vendorCode)}</option>)}</select></label></div>
            : <label className="grid gap-1 text-xs font-semibold text-muted">Direct vendor<select className={field} value={chosen} disabled={!!selected.poSentAt} onChange={(event) => setChosen(event.target.value)}><option value="">Choose vendor</option>{vendorOptions.map((vendor) => <option key={vendor.code} value={vendor.code}>{vendor.name}</option>)}</select></label>}
          {selectedCodes.map((vendorCode) => <div key={vendorCode} className="grid gap-2 rounded-lg border border-line p-3"><b className="text-sm">{vendorName(vendorCode)}</b><label className="grid gap-1 text-xs text-muted">Unit price (₹)<input className={field} inputMode="decimal" value={prices[vendorCode] ?? ''} disabled={!!selected.poSentAt} onChange={(event) => setPrices({ ...prices, [vendorCode]: event.target.value })} /></label><label className="grid gap-1 text-xs text-muted">Expected delivery date and time<input className={field} type="datetime-local" value={dates[vendorCode] ?? ''} disabled={!!selected.poSentAt} onChange={(event) => setDates({ ...dates, [vendorCode]: event.target.value })} /></label></div>)}
          <button className={tw('button button-secondary')} disabled={busy || !!selected.poSentAt} onClick={() => void saveSourcing()}>Save sourcing and quotations</button>
          {mode === 'RFQ' && (selected.rfqVendorCodes ?? []).filter((vendorCode) => !selected.rfqSentTo?.[vendorCode]).map((vendorCode) => <button key={vendorCode} className={tw('button button-secondary')} disabled={busy} onClick={() => void run(() => stdAction(`lines/${selected.id}/rfq/${encodeURIComponent(vendorCode)}/send`, 'POST', { revision: selected.revision, requestId: crypto.randomUUID() }), `RFQ sent to ${vendorName(vendorCode)}.`)}><Send size={15} /> Send RFQ to {vendorName(vendorCode)}</button>)}
          <button className={tw('button button-primary')} disabled={busy || !!selected.poSentAt || !selected.chosenVendorCode || !selected.quotes?.find((quote) => quote.vendorCode === selected.chosenVendorCode)?.expectedAt} onClick={() => void run(() => stdAction(`lines/${selected.id}/order/send`, 'POST', { revision: selected.revision, requestId: crypto.randomUUID() }), 'Purchase order sent.')}><Send size={15} /> Send purchase order</button>
          {selected.poNumber && <p className="text-sm">PO {selected.poNumber} · sent {showDateTime(selected.poSentAt)}</p>}
          </>}
        </div>
        <div className="grid content-start gap-4"><h3 className="font-bold">Delivery</h3><p className="text-sm">Received {selected.receivedQty} of {selected.orderQty} · Original expected {showDateTime(selected.expectedAt)}</p>
          {selected.poSentAt && <><label className="grid gap-1 text-xs text-muted">Revised expected date and time<input className={field} type="datetime-local" value={revisedAt} onChange={(event) => setRevisedAt(event.target.value)} /></label><label className="grid gap-1 text-xs text-muted">Reason for revision<input className={field} value={revisedReason} onChange={(event) => setRevisedReason(event.target.value)} /></label><button className={tw('button button-secondary')} disabled={busy || !revisedReason.trim() || !revisedAt || revisedAt === localDateTime(selected.revisedExpectedAt ?? selected.expectedAt)} onClick={() => void run(() => stdAction(`lines/${selected.id}/expected`, 'PATCH', { revision: selected.revision, revisedExpectedAt: revisedAt, reason: revisedReason }), 'Expected delivery time revised.')}>Save expected time</button>
          <label className="grid gap-1 text-xs text-muted">Quantity received<input className={field} type="number" min="1" max={selected.orderQty - selected.receivedQty} value={receivedQty} onChange={(event) => setReceivedQty(event.target.value)} /></label><label className="grid gap-1 text-xs text-muted">Actual delivery date and time<input className={field} type="datetime-local" value={receivedAt} onChange={(event) => setReceivedAt(event.target.value)} /></label><button className={tw('button button-primary')} disabled={busy || selected.receivedQty >= selected.orderQty || !receivedAt || Number(receivedQty) < 1} onClick={() => void run(() => stdAction(`lines/${selected.id}/receipts`, 'POST', { revision: selected.revision, quantity: Number(receivedQty), receivedAt }), 'Receipt recorded.')}>Record receipt</button>
          {(selected.receipts ?? []).length > 0 && <ul className="text-xs text-muted">{selected.receipts!.map((receipt) => <li key={receipt.id}>{receipt.quantity} received · {showDateTime(receipt.receivedAt)} · {receipt.actor}</li>)}</ul>}
          </>}
        </div>
      </div>}
      {!head && pendingDispatch && <div className="mt-5 rounded-lg border border-line p-4"><h3 className="font-bold">Vendor email needs review</h3><p className="mt-1 text-sm text-muted">{pendingDispatch.kind} to {vendorName(pendingDispatch.vendorCode)} may have been delivered. Check the sending mailbox before retrying.</p><div className="mt-3 flex flex-wrap gap-2"><button className={tw('button button-secondary')} disabled={busy} onClick={() => void run(() => stdAction(`dispatches/${pendingDispatch.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'not-sent' }), 'Email marked not sent. You can retry.')}>Not sent</button><button className={tw('button button-primary')} disabled={busy} onClick={() => void run(() => stdAction(`dispatches/${pendingDispatch.id}/reconcile`, 'POST', { mailboxChecked: true, delivery: 'sent' }), 'Email confirmed sent.')}>Sent</button></div></div>}
      {data?.events.some((event) => event.partId === selected.id) && <div className="mt-6 border-t border-line pt-4"><h3 className="font-bold">History</h3><ul className="mt-2 space-y-1 text-xs text-muted">{data.events.filter((event) => event.partId === selected.id).slice(0, 20).map((event) => <li key={event.id}>{showDateTime(event.at)} · {event.actor} · {event.reason ? `${event.reason} · ` : ''}{event.changes.map((change) => `${change.field}: ${historyValue(change.before)} → ${historyValue(change.after)}`).join(', ')}</li>)}</ul></div>}
    </section></Drawer>}
  </>
}
