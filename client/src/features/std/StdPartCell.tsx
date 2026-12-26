import { SortHead, sortRows, type HeadSort, type SortColumn } from '../../shared/sheet/sort'
import type { StdPart } from './std-api'

type Identity = Pick<StdPart, 'partNo' | 'modelNo' | 'description'>
const join = (...values: (string | undefined)[]) => values.filter((value) => !!value?.trim()).join(' · ')

/**
 * How Purchase Major names a part: the Model no. first, then the description and the part number. A part without a
 * Model no. is named by its description, then its part number.
 */
export function stdPartLines(part: Identity) {
  if (part.modelNo?.trim()) return { main: part.modelNo.trim(), rest: join(part.description, part.partNo) }
  if (part.description?.trim()) return { main: part.description.trim(), rest: part.partNo }
  return { main: part.partNo, rest: '' }
}

/** The title of a part's details and windows: its Model no., or its description without one. */
export const stdPartTitle = (part: Identity) => stdPartLines(part).main

/** The Part column sorts by Model no.; parts without one come last. */
export const STD_MODEL_SORT: SortColumn<{ part: Identity }> = { value: (line) => line.part.modelNo?.trim() }
export const STD_CATEGORIES = ['MECH', 'ELEC', 'PNEU'] as const
/** Where a line stands, in the order it moves. */
export const STD_STATUSES = ['Awaiting approval', 'Awaiting routing', 'Assigned', 'Ready for PO', 'Ordered', 'Delayed', 'Received', 'In stock'] as const
/** How the part's own columns sort, alike on every STD sheet: Part, Label No., Make, Category, Assembly, Remarks. */
export const stdPartSorts = <T extends { part: StdPart }>(): Record<string, SortColumn<T>> => ({
  part: STD_MODEL_SORT,
  label: { value: (line) => line.part.shortForm?.trim() },
  make: { value: (line) => line.part.make?.trim() },
  category: { value: (line) => line.part.category, order: STD_CATEGORIES },
  assembly: { value: (line) => line.part.assemblyName },
  remarks: { value: (line) => line.part.remarks?.trim() },
})
/** A day column sorts by its ISO day (yyyy-mm-dd), so text order is date order. */
export const dayOf = (value?: string) => value?.slice(0, 10) || undefined
/** The order every Purchase Major sheet starts in: Model no. A–Z, equal ones by part number, parts without one last. */
export const byModelNo = <T extends { part: Identity }>(lines: readonly T[]): T[] =>
  sortRows(sortRows(lines, { value: (line) => line.part.partNo }, false), STD_MODEL_SORT, false)

/** The Part heading: a press sorts by Model no. Excel keeps Part no., Model no. and Description in their own columns. */
export function StdPartHead({ sort }: { sort: HeadSort }) {
  return <SortHead sort={sort} name="part" label="Part" className="ui-part-col" columns={['Part no.', 'Model no.', 'Description']} />
}

/**
 * One part in the Part column: its Model no. in bold, its description and part number under it. A press opens its
 * details when `onOpen` is given. Hidden markers give Excel the part number, model number and description.
 */
export function StdPartCell({ part, onOpen }: { part: Identity; onOpen?: () => void }) {
  const { main, rest } = stdPartLines(part)
  const markers = <span hidden>
    <span data-export-part="Part no.">{part.partNo}</span><span data-export-part="Model no.">{part.modelNo}</span><span data-export-part="Description">{part.description}</span>
  </span>
  const title = join(part.modelNo, part.description, part.partNo)
  return <td className="ui-part-col"><div className="ui-part"><span className="ui-part-text">
    {onOpen
      ? <button type="button" title={title} aria-label={`Open ${part.partNo} details`} aria-haspopup="dialog" onClick={(event) => { event.stopPropagation(); onOpen() }}>{main}</button>
      : <strong title={title}>{main}</strong>}
    {rest && <small title={rest}>{rest}</small>}
    {markers}
  </span></div></td>
}

/** A part named in a window or a review: Model no. in bold, description and part number under it. */
export function StdPartName({ part }: { part: Identity }) {
  const { main, rest } = stdPartLines(part)
  return <span className="block min-w-0"><b className="block break-words font-semibold text-ink">{main}</b>{rest && <small className="block break-words text-small font-normal text-muted">{rest}</small>}</span>
}
