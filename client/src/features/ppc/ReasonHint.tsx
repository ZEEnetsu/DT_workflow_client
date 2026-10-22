import { reasonIssue } from '../../domain/input-rules'
import type { SheetController } from '../../shared/sheet/useSheet'

/** What the server will say about a PPC sheet's batch reason, shown under the save bar before Save all. */
export function sheetReasonProblem(sheet: Pick<SheetController, 'reason' | 'summary'>) {
  return sheet.summary.reasonItems.length > 0 && sheet.reason.trim() ? reasonIssue(sheet.reason) : undefined
}

export function ReasonHint({ sheet }: { sheet: SheetController }) {
  const problem = sheetReasonProblem(sheet)
  return problem ? <p role="alert" className="m-0 border-t border-line-soft px-5 py-2 text-[12px] text-danger-ink max-[640px]:px-3">{problem}</p> : null
}
