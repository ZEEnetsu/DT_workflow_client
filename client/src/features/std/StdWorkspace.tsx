import { useEffect, useMemo, useState } from 'react'
import { Check, FileDown, Send, UploadCloud } from 'lucide-react'
import { useAuth } from '../../state/auth'
import { PageHeading, StatusBadge } from '../../shared/components/ui'
import { ScrollableTable } from '../../shared/components/ScrollableTable'
import { tw } from '../../shared/styles/classes'
import { commitStdImport, getStdOrder, listStdOrders, localDateTime, previewStdImport, purchaseAccounts, showDateTime, stdAction, type StdImportPreview, type StdLine, type StdOrder, type StdView } from './std-api'

const localNow = () => localDateTime(new Date().toISOString())
const number = (value: number) => Number.isFinite(value) ? value.toLocaleString('en-IN') : '—'
const historyValue = (value: unknown) => value == null ? '—' : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? showDateTime(value) : typeof value === 'object' ? JSON.stringify(value) : String(value)
const label = (line: StdLine) => line.poSentAt ? line.receivedQty >= line.orderQty ? 'Received' : `Ordered · ${line.receivedQty}/${line.orderQty} received` : line.orderQty === 0 ? 'In stock' : line.chosenVendorCode ? 'Ready for PO' : line.approvedAt ? line.assigneeId ? 'Assigned' : 'Awaiting assignment' : 'Awaiting approval'
const field = 'rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink'

export function StdWorkspace() {
  const { has } = useAuth()
  const head = has('std:import')
  const [orders, setOrders] = useState<StdOrder[]>([])
  const [code, setCode] = useState('')
  const [data, setData] = useState<StdView | null>(null)
  const [accounts, setAccounts] = useState<{ id: string; name: string; loginId: string }[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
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

  const loadOrders = async () => {
    const result = await listStdOrders()
    setOrders(result.orders)
    setCode((current) => result.orders.some((order) => order.code === current) ? current : result.orders[0]?.code ?? '')
  }
  const load = async (orderCode = code) => {
    if (!orderCode) return
    setData(await getStdOrder(orderCode))
  }
  useEffect(() => {
    void loadOrders().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load STD orders.'))
    if (head) void purchaseAccounts().then((result) => setAccounts(result.accounts)).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load Purchase accounts.'))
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
    try { await action(); await load(); setNotice(success) }
    catch (cause) { await load().catch(() => undefined); setError(cause instanceof Error ? cause.message : 'Action failed.') }
    finally { setBusy(false) }
  }
  const importFile = async (file?: File) => {
    if (!file) return
    setBusy(true); setError(''); setNotice(''); setPreview(null)
    try { setPreview(await previewStdImport(code, file)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read BOP LIST.') }
    finally { setBusy(false) }
  }
  const visible = useMemo(() => data?.lines.filter((line) => `${line.part.partNo} ${line.part.description} ${line.part.assemblyName} ${line.part.modelNo} ${line.part.make} ${line.assigneeName ?? ''}`.toLowerCase().includes(search.toLowerCase().trim())) ?? [], [data, search])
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
    <section className={`${tw('surface')} mb-5 p-4`}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-60 gap-1 text-xs font-semibold text-muted">Machine order
          <select className={field} value={code} onChange={(event) => setCode(event.target.value)}>{orders.map((order) => <option key={order.code} value={order.code}>{order.code} · {order.name} · {order.machineCount} machine{order.machineCount === 1 ? '' : 's'}</option>)}</select>
        </label>
        {head && code && <>
          <label className={`${tw('button button-primary')} cursor-pointer`}><UploadCloud size={16} /> {busy ? 'Checking…' : 'Upload BOP LIST'}<input className={tw('sr-only')} type="file" accept=".xlsx" disabled={busy} onChange={(event) => { void importFile(event.target.files?.[0]); event.target.value = '' }} /></label>
          <a className={tw('button button-secondary')} href={`/api/std/orders/${encodeURIComponent(code)}/template`}><FileDown size={16} /> Download numbered list</a>
        </>}
      </div>
      {!orders.length && <p className="mt-3 text-sm text-muted">{head ? 'No published machine orders yet.' : 'No STD parts have been assigned to this account yet.'}</p>}
    </section>

    {preview && <section className={`${tw('surface')} mb-5 p-5`} aria-label="STD import review">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Import review · {preview.rows.length} rows</h2><button className={tw('button button-secondary')} onClick={() => setPreview(null)}>Close</button></div>
      {preview.issues.length ? <><p className="mt-2 text-sm text-danger-ink">Correct these cells in the workbook, then upload it again. Nothing was imported.</p><ul className="mt-3 max-h-72 list-disc overflow-y-auto pl-5 text-sm">{preview.issues.map((issue, index) => <li key={`${issue.row}-${issue.column}-${index}`}>Row {issue.row} · {issue.column}: {issue.message}</li>)}</ul></>
        : <><p className="mt-2 text-sm text-muted">Check generated part numbers and shortages before committing. Later workbook columns are ignored.</p><div className="mt-3 max-h-72 overflow-auto"><table className={tw('data-table')}><thead><tr><th>Row</th><th>Part no.</th><th>Assembly</th><th>Description</th><th>REQ QTY/MC</th><th>IN STOCK</th><th>ORDER QTY</th><th>Action</th></tr></thead><tbody>{preview.rows.map((row) => <tr key={row.row}><td>{row.row}</td><td>{row.partNo}</td><td>{row.assemblyName}</td><td>{row.description}</td><td>{row.reqQtyPerMachine}</td><td>{row.inStock}</td><td>{row.orderQty}</td><td>{row.action}</td></tr>)}</tbody></table></div><button className={`${tw('button button-primary')} mt-4`} disabled={busy || !preview.id} onClick={() => void run(async () => { await commitStdImport(preview.id!); setPreview(null) }, 'STD parts imported. Review and approve each order quantity.')}>Commit import</button></>}
    </section>}

    {data && <section className={tw('surface table-surface')}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4"><div><h2 className="text-lg font-bold">STD main sheet</h2><p className="text-xs text-muted">{visible.length} of {data.lines.length} parts · {data.order.status}</p></div><input className={field} aria-label="Search STD parts" placeholder="Search part, assembly or person" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      <ScrollableTable><table className={tw('data-table')}><thead><tr>
        {['ASSY NAME', 'MECH/ELEC/PNEU', 'PART NO.', 'DESCRIPTION', 'MODEL NO.', 'MAKE', 'REQ QTY/MC', 'IN STOCK', 'ORDER QTY', 'APPROVED BY', 'ORDER', 'ORDER DATE', 'EXPECTED DATE', 'RECEIVED DATE / INSTOCK CHECK DATE', 'RESPONSIBLE PERSON', 'PRICE PER UNIT(RS.)', 'Action'].map((name) => <th key={name}>{name}</th>)}
      </tr></thead><tbody>{visible.map((line) => {
        const quote = line.quotes?.find((item) => item.vendorCode === line.chosenVendorCode)
        const completedAt = line.orderQty > 0 && line.receivedQty >= line.orderQty ? [...line.receipts ?? []].map((receipt) => receipt.receivedAt).sort().at(-1) : undefined
        return <tr key={line.id}>
          <td>{line.part.assemblyName}</td><td>{line.part.category}</td><td className="font-mono font-semibold">{line.part.partNo}</td><td>{line.part.description}</td><td>{line.part.modelNo}</td><td>{line.part.make}</td>
          <td>{number(line.reqQtyPerMachine)}</td><td>{number(line.inStock)}</td><td className="font-semibold">{number(line.orderQty)}</td><td>{line.approvedBy ?? '—'}</td>
          <td>{line.poNumber ? `${line.poNumber} · ${label(line)}` : label(line)}</td><td>{showDateTime(line.poSentAt)}</td><td>{showDateTime(line.revisedExpectedAt ?? line.expectedAt)}</td>
          <td>{line.orderQty === 0 ? showDateTime(line.approvedAt) : completedAt ? showDateTime(completedAt) : line.receivedQty ? `${line.receivedQty}/${line.orderQty} received` : '—'}</td>
          <td>{line.assigneeName ?? '—'}</td><td>{quote?.price || '—'}</td><td><button className={tw('button button-secondary')} aria-label={`Open ${line.part.partNo}`} aria-expanded={selectedId === line.id} onClick={() => setSelectedId(selectedId === line.id ? null : line.id)}>Open</button></td>
        </tr>
      })}</tbody></table></ScrollableTable>
      {!visible.length && <p className="p-5 text-sm text-muted">No STD parts to show.</p>}
    </section>}

    {selected && <section className={`${tw('surface')} mt-5 p-5`} aria-label={`STD part ${selected.part.partNo}`}>
      <div className="flex items-center justify-between gap-3"><div><p className="text-xs font-semibold text-accent">{head ? 'ELECTRICAL HEAD' : 'PURCHASE'} / PART</p><h2 className="text-xl font-bold">{selected.part.partNo} · {selected.part.description}</h2><p className="text-sm text-muted">{selected.part.assemblyName} · Required {selected.reqQtyPerMachine} per machine · {selected.orderQty} to order</p></div><button className={tw('button button-secondary')} onClick={() => setSelectedId(null)}>Close</button></div>
      {head ? <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div className="grid gap-3"><h3 className="font-bold">Stock and approval</h3><label className="grid gap-1 text-xs font-semibold text-muted">IN STOCK<input className={field} type="number" min="0" value={stock} disabled={!!selected.poSentAt} onChange={(event) => setStock(event.target.value)} /></label><label className="grid gap-1 text-xs font-semibold text-muted">Reason for stock correction<input className={field} value={stockReason} disabled={!!selected.poSentAt} onChange={(event) => setStockReason(event.target.value)} /></label><div className="flex flex-wrap gap-2"><button className={tw('button button-secondary')} disabled={busy || !!selected.poSentAt || Number(stock) === selected.inStock || !stockReason.trim()} onClick={() => void run(() => stdAction(`lines/${selected.id}/stock`, 'PATCH', { revision: selected.revision, inStock: Number(stock), reason: stockReason }), 'Stock corrected. Approve the new shortage.')}>Save stock</button><button className={tw('button button-primary')} disabled={busy || !!selected.approvedAt || !!selected.poSentAt || data?.order.status !== 'Active'} onClick={() => void run(() => stdAction(`lines/${selected.id}/approve`, 'POST', { revision: selected.revision }), 'Order quantity approved.')}><Check size={16} /> Approve {selected.orderQty} to order</button></div></div>
        <div className="grid content-start gap-3"><h3 className="font-bold">Route to Purchase</h3><label className="grid gap-1 text-xs font-semibold text-muted">Responsible person<select className={field} value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">Choose Purchase account</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.loginId}</option>)}</select></label><button className={tw('button button-primary')} disabled={busy || (!selected.approvedAt && !selected.poSentAt) || !assignee || assignee === selected.assigneeId || data?.order.status !== 'Active'} onClick={() => void run(() => stdAction(`lines/${selected.id}/assign`, 'POST', { revision: selected.revision, purchaseUserId: assignee }), 'Part routed to Purchase.')}>Assign part</button><p className="text-xs text-muted">Each assigned Purchase account sees only its own parts.</p></div>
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
    </section>}
  </>
}
