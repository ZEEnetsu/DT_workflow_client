import { useEffect, useState } from 'react'
import { PageHeading } from '../../shared/components/ui'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { tw } from '../../shared/styles/classes'
import { commitStdImport, getStdOrder, previewStdImport, purchaseAccounts, type StdImportPreview, type StdView } from './std-api'
import { StdImportIssues } from './StdImportIssues'
import { StdSheet } from './StdSheet'
import { useStdOrder } from './StdOrderScope'
import { useOnChange } from '../../shared/hooks/useOnChange'

/** Electrical Head's STD sheet. Every row action is on the sheet or in a focused dialog. */
export function StdWorkspace() {
  const { orders, code } = useStdOrder()
  const [data, setData] = useState<StdView | null>(null)
  const [accounts, setAccounts] = useState<{ id: string; name: string; loginId: string; purchaseRoute: 'major' | 'minor' }[]>([])
  const [accountsLoaded, setAccountsLoaded] = useState(false)
  const [preview, setPreview] = useState<StdImportPreview | null>(null)
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const load = async (orderCode = code) => { if (orderCode) setData(await getStdOrder(orderCode)) }

  useEffect(() => {
    const refresh = () => void purchaseAccounts().then((result) => { setAccounts(result.accounts); setAccountsLoaded(true) }).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load Purchase accounts.'))
    refresh()
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, 30_000)
    return () => { window.removeEventListener('focus', refresh); window.clearInterval(timer) }
  }, [])
  useOnChange([code], () => { setData(null); setPreview(null); setError(''); setNotice('') })
  useEffect(() => {
    void load(code).catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load STD parts.'))
  }, [code])

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError(''); setNotice('')
    try { await action(); await load(); setNotice(success); return true }
    catch (cause) { await load().catch(() => undefined); setError(cause instanceof Error ? cause.message : 'Action failed.'); return false }
    finally { setBusy(false) }
  }
  const importFile = async (file?: File) => {
    if (!file) return
    setBusy(true); setError(''); setNotice(''); setPreview(null); setFileName(file.name)
    try { setPreview(await previewStdImport(code, file)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read the STD list.') }
    finally { setBusy(false) }
  }

  return <>
    <PageHeading eyebrow="ELECTRICAL HEAD / STD" title="Standard parts" />
    <PersistentMessage scope={`std-${code}-error`} text={error} onDismiss={() => setError('')} className={`${tw('mail-banner')} mb-4 text-danger-ink`} />
    <PersistentMessage scope={`std-${code}-notice`} text={notice} kind="success" onDismiss={() => setNotice('')} className={`${tw('mail-banner')} mb-4`} />
    {!orders.length && <section className={`${tw('surface')} mb-5 p-6 text-body text-muted`}>No published machine orders yet.</section>}
    {preview && !!preview.issues.length && <StdImportIssues issues={preview.issues} fileName={fileName} layout={preview.layout} onClose={() => setPreview(null)} />}
    {preview && !preview.issues.length && <section className={`${tw('surface')} mb-5 p-5`} aria-label="STD import review">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-head font-bold">Import review · {preview.rows.length} rows</h2><button className={tw('button button-secondary')} onClick={() => setPreview(null)}>Close</button></div>
      <p className="mt-2 text-body text-muted">Check part numbers, labels and shortages before committing. An optional APPROVED BY column is also read.</p><div className="mt-3 max-h-72 overflow-auto"><table className={tw('data-table')}><thead><tr><th>Row</th><th>Part no.</th><th>Label No.</th><th>Assembly</th><th>Remarks</th><th>Description</th><th>REQ QTY/MC</th><th>IN STOCK</th><th>ORDER QTY</th><th>Approved by</th><th>Action</th></tr></thead><tbody>{preview.rows.map((row) => <tr key={row.row}><td>{row.row}</td><td>{row.partNo}</td><td>{row.shortForm}</td><td>{row.assemblyName}</td><td>{row.remarks}</td><td>{row.description}</td><td>{row.reqQtyPerMachine}</td><td>{row.inStock}</td><td>{row.orderQty}</td><td>{row.approvalPreview ?? 'Awaiting approval'}</td><td>{row.action}</td></tr>)}</tbody></table></div><button className={`${tw('button button-primary')} mt-4`} disabled={busy || !preview.id} onClick={() => void run(async () => { await commitStdImport(preview.id!); setPreview(null) }, 'STD parts imported. Approve rows without an approver name.')}>Commit import</button>
    </section>}
    {data && <StdSheet data={data} accounts={accounts} accountsLoaded={accountsLoaded} onUpload={(file) => void importFile(file)} busy={busy} onAction={run} />}
  </>
}
