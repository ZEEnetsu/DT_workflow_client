import { AlertTriangle, X } from 'lucide-react'
import { tw } from '../../shared/styles/classes'
import type { StdImportIssue } from './std-api'

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** What a cell held, quoted; an empty cell says so instead of showing nothing. */
function Found({ value }: { value?: string }) {
  return value ? <span className="break-all text-ink">“{value}”</span> : <span className="italic text-muted">empty</span>
}

function CellBadge({ cell }: { cell?: string }) {
  return <span className="inline-flex min-w-11 justify-center rounded-md bg-danger-soft px-1.5 py-0.5 font-mono text-[12px] font-bold text-danger-ink">{cell ?? '—'}</span>
}

/**
 * The problems an STD upload was refused for, each pinned to its cell: problems with the tab come first,
 * then the header row, then the part rows grouped by sheet row with the part they describe.
 */
export function StdImportIssues({ issues, fileName, layout, onClose }: { issues: StdImportIssue[]; fileName?: string; layout?: string; onClose: () => void }) {
  const general = issues.filter((issue) => issue.kind === 'sheet' || (issue.kind === 'header' && !issue.expected))
  const headers = issues.filter((issue) => issue.kind === 'header' && issue.expected)
  const rowIssues = issues.filter((issue) => !issue.kind || issue.kind === 'row')
  const groups = [...rowIssues.reduce((map, issue) => map.set(issue.row, [...map.get(issue.row) ?? [], issue]), new Map<number, StdImportIssue[]>())]
  const rowCount = groups.length + (headers.length ? 1 : 0)
  return <section className={`${tw('surface')} mb-5 p-5 max-[640px]:p-4`} aria-label="STD upload problems">
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-danger-soft text-danger-ink"><AlertTriangle size={19} aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-widest text-muted">STD list check{fileName ? <> · <span className="normal-case tracking-normal">{fileName}</span></> : null}</p>
          <h2 className="mt-0.5 text-lg font-bold text-ink" role="alert">Nothing imported · {plural(issues.length, 'problem')}{rowCount ? ` in ${plural(rowCount, 'row')}` : ''}</h2>
          <p className="mt-0.5 text-[13px] text-ink-soft">Fix these cells in the STD tab, then upload the file again.</p>
        </div>
      </div>
      <button type="button" className={tw('icon-button')} aria-label="Close upload problems" onClick={onClose}><X size={16} /></button>
    </div>

    {!!general.length && <ul className="mt-4 grid gap-2">{general.map((issue, index) => <li key={`g${index}`} className="flex items-start gap-3 rounded-lg bg-danger-soft px-3 py-2.5 text-[13px] font-semibold text-danger-ink">{issue.cell && <span className="font-mono">{issue.cell}</span>}<span>{issue.message}</span></li>)}</ul>}

    {!!headers.length && <div className="mt-4">
      <h3 className="text-[13px] font-bold text-ink">Header row <span className="font-normal text-muted">· row 1{layout ? `, compared with the ${layout} layout` : ''}</span></h3>
      <div className="mt-2 overflow-x-auto rounded-lg border border-line-soft">
        <table className="w-full text-left text-[13px]">
          <thead className="bg-surface-soft text-[11px] uppercase tracking-wider text-muted"><tr><th className="px-3 py-2 font-bold">Cell</th><th className="px-3 py-2 font-bold">Your header</th><th className="px-3 py-2 font-bold">Expected</th></tr></thead>
          <tbody>{headers.map((issue) => <tr key={issue.cell} className="border-t border-line-soft"><td className="px-3 py-2"><CellBadge cell={issue.cell} /></td><td className="px-3 py-2"><Found value={issue.value} /></td><td className="px-3 py-2 font-semibold text-ink">{issue.expected}</td></tr>)}</tbody>
        </table>
      </div>
    </div>}

    {!!groups.length && <ol className="mt-4 max-h-[26rem] overflow-y-auto overscroll-contain rounded-lg border border-line-soft" aria-label="Problems by row">
      {groups.map(([row, list]) => <li key={row} className="border-b border-line-soft last:border-b-0">
        <div className="sticky top-0 z-[1] flex min-w-0 items-baseline gap-2 bg-surface-soft px-3 py-1.5 text-[12px]">
          <strong className="shrink-0 text-ink">Row {row}</strong>
          {list[0].partNo && <span className={`${tw('part-code')} shrink-0`}>{list[0].partNo}</span>}
          {list[0].description && <span className="min-w-0 truncate text-muted">{list[0].description}</span>}
        </div>
        <ul>{list.map((issue, index) => <li key={`${issue.cell}-${index}`} className="grid grid-cols-[auto_minmax(7rem,10rem)_minmax(12rem,24rem)_1fr] items-baseline gap-x-3 px-3 py-2 text-[13px] max-[720px]:grid-cols-[auto_1fr] max-[720px]:gap-y-0.5">
          <CellBadge cell={issue.cell} />
          <span className="truncate text-muted max-[720px]:text-[12px]">{issue.column}</span>
          <span className="font-semibold text-ink max-[720px]:col-start-2">{issue.message}</span>
          <span className="text-[12px] text-muted max-[720px]:col-start-2">found <Found value={issue.value} /></span>
        </li>)}</ul>
      </li>)}
    </ol>}
  </section>
}
