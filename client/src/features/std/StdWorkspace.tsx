import { useEffect, useState } from 'react'
import { I } from '../../shared/ui/icons'
import { PersistentMessage } from '../../shared/components/PersistentMessage'
import { Button } from '../../shared/ui/Button'
import { Empty, Loading, Message } from '../../shared/ui/Message'
import { Group, Window } from '../../shared/ui/Window'
import { commitStdImport, getStdOrder, previewStdImport, purchaseAccounts, type StdImportPreview, type StdView } from './std-api'
import { StdImportIssues } from './StdImportIssues'
import { StdSheet } from './StdSheet'
import { useStdOrder } from './StdOrderScope'
import { useOnChange } from '../../shared/hooks/useOnChange'

type Upload = { file: string; preview: StdImportPreview | null; committing: boolean }

/** Electrical Head's STD sheet. Every row action is on the sheet, in the part's details or in a focused window. */
export function StdWorkspace() {
  const { orders, code } = useStdOrder()
  const [data, setData] = useState<StdView | null>(null)
  const [accounts, setAccounts] = useState<{ id: string; name: string; loginId: string; purchaseRoute: 'major' | 'minor' }[]>([])
  const [accountsLoaded, setAccountsLoaded] = useState(false)
  const [upload, setUpload] = useState<Upload | null>(null)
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
  useOnChange([code], () => { setData(null); setUpload(null); setError(''); setNotice('') })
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
    setBusy(true); setError(''); setNotice(''); setUpload({ file: file.name, preview: null, committing: false })
    try { const preview = await previewStdImport(code, file); setUpload((current) => current && { ...current, preview }) }
    catch (cause) { setUpload(null); setError(cause instanceof Error ? cause.message : 'Could not read the STD list.') }
    finally { setBusy(false) }
  }
  const commit = async () => {
    const id = upload?.preview?.id
    if (!id) return
    setUpload((current) => current && { ...current, committing: true })
    const okay = await run(() => commitStdImport(id), 'STD parts imported. Approve rows without an approver name.')
    if (okay) setUpload(null); else setUpload((current) => current && { ...current, committing: false })
  }

  const notices = <>
    <PersistentMessage scope={`std-${code}-error`} text={error} onDismiss={() => setError('')} />
    <PersistentMessage scope={`std-${code}-notice`} text={notice} kind="success" onDismiss={() => setNotice('')} />
  </>
  return <>
    {!orders.length ? <Empty title="No published machine orders yet">The STD sheet opens once the Director publishes a machine order.</Empty>
      : data ? <StdSheet data={data} accounts={accounts} accountsLoaded={accountsLoaded} onUpload={(file) => void importFile(file)} busy={busy} onAction={run} notices={notices} />
      : error ? <Message action={{ label: 'Try again', onSelect: () => { setError(''); void load().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load STD parts.')) } }}>{error}</Message>
      : <Loading label="Loading STD parts…" />}
    {upload && <StdImportWindow upload={upload} onCommit={() => void commit()} onClose={() => { if (!upload.committing) setUpload(null) }} />}
  </>
}

const ACTION = { add: 'New', update: 'Changed' } as const

/** The STD list as the server read it: its problems pinned to their cells, or every row to check before the commit. */
function StdImportWindow({ upload, onCommit, onClose }: { upload: Upload; onCommit: () => void; onClose: () => void }) {
  const { preview, committing } = upload
  const checking = !preview
  const issues = preview?.issues ?? []
  const rows = preview?.rows ?? []
  const ready = !!preview && !issues.length
  const added = rows.filter((row) => row.action === 'add').length
  return <Window id="std-import" size="l" title={upload.file} line={checking ? 'Checking the STD list…' : issues.length ? 'STD list check' : 'STD list review'} busy={checking || committing} closeLabel="Close STD list review" onClose={onClose}
    summary={ready && `${added} new · ${rows.length - added} changed`}
    actions={!checking && <>
      <Button disabled={committing} onClick={onClose}>{ready ? 'Cancel' : 'Close'}</Button>
      {ready && <Button kind="main" icon={I.file} busy={committing} busyLabel="Committing…" disabled={!preview.id} onClick={onCommit}>Commit import</Button>}
    </>}>
    {checking ? <Loading label="Checking the STD list…" rows={4} />
      : issues.length ? <StdImportIssues issues={issues} layout={preview.layout} />
      : <Group title="Rows" aside={rows.length} line="Check part numbers, labels and shortages before committing. An APPROVED BY column in the file is read too.">
        <div className="std-review" role="region" aria-label="Rows to import" tabIndex={0}><table>
          <thead><tr><th className="ui-num">Row</th><th>Part no.</th><th>Label No.</th><th>Description</th><th>Assembly</th><th>Remarks</th><th className="ui-num">REQ QTY/MC</th><th className="ui-num">IN STOCK</th><th className="ui-num">ORDER QTY</th><th>Approved by</th><th>Action</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.row}>
            <td className="ui-num">{row.row}</td><td><b>{row.partNo}</b></td><td>{row.shortForm || '—'}</td><td>{row.description || '—'}</td><td>{row.assemblyName}</td><td>{row.remarks || '—'}</td>
            <td className="ui-num">{row.reqQtyPerMachine}</td><td className="ui-num">{row.inStock}</td><td className="ui-num"><b>{row.orderQty}</b></td>
            <td>{row.approvalPreview ?? <span className="text-muted">Awaiting approval</span>}</td><td>{ACTION[row.action]}</td>
          </tr>)}</tbody>
        </table></div>
      </Group>}
  </Window>
}
