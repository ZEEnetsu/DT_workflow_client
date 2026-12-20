import { Nil } from '../../shared/ui/Status'

/** How far from its day a standard part came, or still is: "+3 days" is late, "−2 days" was early. */
export function StdDelayBadge({ days }: { days?: number }) {
  if (days === undefined) return <Nil />
  if (days === 0) return <span className="ui-delay">On time</span>
  const count = Math.abs(days)
  return <span className="ui-delay" data-s={days > 2 ? 'problem' : days > 0 ? 'todo' : undefined}>{days > 0 ? '+' : '−'}{count} {count === 1 ? 'day' : 'days'}</span>
}
