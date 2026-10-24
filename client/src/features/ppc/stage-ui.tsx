import { dayLabel, dueText } from "../../domain/days";
import { StatusBadge } from "../../shared/components/ui";
import { tw } from "../../shared/styles/classes";

type Tone = "neutral" | "blue" | "green" | "amber" | "red" | "purple";

/** Queue tabs with a count each; a tab's tone colours its count while it has parts. */
export function QueueTabs<T extends string>({ label, tabs, labels, counts, tones, value, onChange }: {
  label: string
  tabs: readonly T[]
  labels: Record<T, string>
  counts: Record<T, number>
  /** Recipe names for the count chip, e.g. 'q-tone-reject'. */
  tones: Partial<Record<T, string>>
  value: T
  onChange: (tab: T) => void
}) {
  return <div className={tw("q-tabs")} role="tablist" aria-label={label}>{tabs.map((tab) =>
    <button key={tab} type="button" role="tab" aria-selected={value === tab} className={tw("qr-tab")} onClick={() => onChange(tab)}>
      {labels[tab]}<span className={tw(`qr-tab-count ${counts[tab] && tones[tab] ? tones[tab] : "qr-tone-none"}`)}>{counts[tab]}</span>
    </button>)}
  </div>;
}

/** How a day stands against today: "2d late" (red), "due today" or "in 2d" (amber), "in 9d" (blue). */
export function DueChip({ days }: { days: number }) {
  const tone: Tone = days < 0 ? "red" : days <= 3 ? "amber" : "blue";
  return <StatusBadge tone={tone}>{dueText(days)}</StatusBadge>;
}

/** How late an order came or still is: "3 days late" (red), "On time" (green), or a dash while nothing is late. */
export function DelayBadge({ days }: { days?: number }) {
  if (days === undefined) return <span className={tw("muted-cell")}>—</span>;
  return days ? <StatusBadge tone="red">{days} {days === 1 ? "day" : "days"} late</StatusBadge> : <StatusBadge tone="green">On time</StatusBadge>;
}

/** An agreed day with its chip, e.g. "22 Oct" + "2d late"; once done, the day alone. */
export function DueDay({ day, days, done }: { day?: string; days?: number; done?: boolean }) {
  if (!day || days === undefined) return <span className={tw("muted-cell")}>No date</span>;
  return <span className="inline-flex flex-wrap items-center gap-1.5">
    <span className="tabular-nums">{dayLabel(day)}</span>
    {!done && <DueChip days={days} />}
  </span>;
}
