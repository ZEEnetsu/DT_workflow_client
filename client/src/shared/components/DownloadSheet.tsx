import { useState, type MouseEvent } from 'react'
import { Download } from 'lucide-react'
import { downloadSheet } from '../../lib/export-api'
import { saveBlob } from '../../lib/storage'
import { readTable } from '../sheet/sheet-export'
import { tw } from '../styles/classes'
import { BusyIcon } from './ui'
import { PersistentMessage } from './PersistentMessage'

/** What a sheet's Download button saves: the file's name, and why it is unavailable right now (unsaved edits). */
export interface SheetDownload { name: string; blocked?: string; prepareDownload?: () => void; finishDownload?: () => void }

/**
 * Saves the sheet below this header as Excel, exactly as shown. The table is the first one inside the nearest
 * `[data-sheet-scope]` or `<section>` around the button, which is where every sheet keeps its header and table.
 */
export function DownloadSheetButton({ name, blocked, prepareDownload, finishDownload }: SheetDownload) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const download = async (event: MouseEvent<HTMLButtonElement>) => {
    const container = event.currentTarget.closest('[data-sheet-scope], section')
    setError(null)
    setBusy(true)
    try {
      prepareDownload?.()
      let payload
      try {
        const table = container?.querySelector('table')
        if (!table) throw new Error('Nothing to download yet.')
        payload = readTable(table)
      } finally { finishDownload?.() }
      const { blob, filename } = await downloadSheet(name, payload)
      saveBlob(blob, filename)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Download failed.')
    } finally { setBusy(false) }
  }
  return <>
    <PersistentMessage scope={`download-${name}-error`} text={error} onDismiss={() => setError(null)} />
    <button className={`${tw('button button-secondary toolbar-button')} ui-btn`} type="button" disabled={busy || !!blocked} title={blocked ?? 'Download this sheet as Excel, as shown'} onClick={(event) => void download(event)}>
      <BusyIcon busy={busy} icon={Download} /> {busy ? 'Downloading…' : 'Download'}
    </button>
  </>
}
