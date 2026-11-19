import { StatusBadge } from '../../shared/components/ui'
import { tw } from '../../shared/styles/classes'

export function StdDelayBadge({ days }: { days?: number }) {
  if (days === undefined) return <span className={tw('muted-cell')}>—</span>
  if (days === 0) return <StatusBadge tone="green">On time</StatusBadge>
  const count = Math.abs(days)
  return <StatusBadge tone={days > 0 ? 'red' : 'green'}>{days > 0 ? '+' : '−'}{count} {count === 1 ? 'day' : 'days'}</StatusBadge>
}
