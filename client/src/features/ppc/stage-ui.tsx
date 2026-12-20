import { dayLabel, dueText } from "../../domain/days";

/** How a day stands against today: "2d late", "due today" or "in 2d" stand out, "in 9d" stays quiet. */
export function DueChip({ days }: { days: number }) {
  return <span className="ui-delay" data-s={days < -2 ? "problem" : days <= 3 ? "todo" : undefined}>{dueText(days)}</span>;
}

/** An agreed day with its chip, e.g. "22 Oct" + "2d late"; once done, the day alone. */
export function DueDay({ day, days, done }: { day?: string; days?: number; done?: boolean }) {
  if (!day || days === undefined) return <span className="text-muted">No date</span>;
  return <span className="inline-flex flex-wrap items-center gap-1.5">
    <span className="tabular-nums">{dayLabel(day)}</span>
    {!done && <DueChip days={days} />}
  </span>;
}
