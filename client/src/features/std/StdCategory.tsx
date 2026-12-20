import { tw } from '../../shared/styles/classes'
import { Select } from '../../shared/ui/Select'

export type CategoryOrder = 'original' | 'asc' | 'desc'
const categories = ['MECH', 'ELEC', 'PNEU']

export function sortByCategory<T extends { part: { category: string } }>(rows: T[], order: CategoryOrder): T[] {
  if (order === 'original') return rows
  const rank = (value: string) => {
    const index = categories.indexOf(value)
    return index < 0 ? categories.length : index
  }
  return [...rows].sort((a, b) => (rank(a.part.category) - rank(b.part.category)) * (order === 'asc' ? 1 : -1))
}

export function CategorySort({ value, onChange }: { value: CategoryOrder; onChange: (value: CategoryOrder) => void }) {
  return <label className="inline-flex items-center gap-2 text-small font-bold text-ink-soft">Sort Category
    <Select className={tw('toolbar-select')} aria-label="Sort by Category" value={value} onChange={(event) => onChange(event.target.value as CategoryOrder)}>
      <option value="original">Default</option><option value="asc">MECH → ELEC → PNEU</option><option value="desc">PNEU → ELEC → MECH</option>
    </Select>
  </label>
}
