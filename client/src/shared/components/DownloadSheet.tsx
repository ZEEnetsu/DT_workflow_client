import { useState, type MouseEvent } from 'react'
import { Download } from 'lucide-react'
import { downloadSheet } from '../../lib/export-api'
import { saveBlob } from '../../lib/storage'
import { readTable } from '../sheet/sheet-export'
import { tw } from '../styles/classes'
import { BusyIcon, StatusBadge } from './ui'

/** What a sheet's Download button saves: the file's name, and why it is unavailable right now (unsaved edits). */
export interface SheetDownload { name: string; blocked?: string }

/**
 * Saves the sheet below this header as Excel, exactly as shown. The table is the first one inside the nearest
 * `[data-sheet-scope]` or `<section>` around the button, which is where every sheet keeps its header and table.
 */
export function DownloadSheetButton({ name, blocked }: SheetDownload) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const download = async (event: MouseEvent<HTMLButtonElement>) => {
    const table = event.currentTarget.closest('[data-sheet-scope], section')?.querySelector('table')
    setError(null)
    if (!table) { setError('Nothing to download yet.'); return }
    setBusy(true)
    try {
      const { blob, filename } = await downloadSheet(name, readTable(table))
      saveBlob(blob, filename)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Download failed.')
    } finally { setBusy(false) }
  }
  return <>
    {error && <span role="alert"><StatusBadge tone="red">{error}</StatusBadge></span>}
    <button className={tw('button button-secondary toolbar-button')} type="button" disabled={busy || !!blocked} title={blocked ?? 'Download this sheet as Excel, as shown'} onClick={(event) => void download(event)}>
      <BusyIcon busy={busy} icon={Download} /> {busy ? 'Downloading…' : 'Download'}
    </button>
  </>
}
