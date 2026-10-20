import { qualityChips, returnProgress } from "../../domain/quality";
import { orderShort } from "../../domain/model";
import type { Part } from "../../domain/types";
import { StatusBadge } from "../../shared/components/ui";
import { tw } from "../../shared/styles/classes";

/**
 * Read-only inspection chips from the server ledger, two at most: OK progress, then where an open
 * return stands ("Rework 1 · In transit", "Re-order · RFQ sent") or else the next open item.
 */
export function QualityCell({ part }: { part: Part }) {
  const ledger = part.quality?.ledger;
  if (!ledger) {
    const short = orderShort(part);
    return short > 0
      ? <span className={tw("qr-sheet-chips")} title="The order now needs more pieces than the purchase order asked for; re-order them once it is delivered."><StatusBadge tone="amber">Short {short} · re-order after delivery</StatusBadge></span>
      : <span className={tw("muted-cell")}>—</span>;
  }
  const chips = qualityChips(ledger);
  const progress = returnProgress(part);
  const shown = progress ? [chips[0], { label: progress.chip, tone: progress.tone }] : chips.slice(0, 2);
  const more = chips.length - 2;
  return (
    <span className={tw("qr-sheet-chips")} title={[...new Set([...shown, ...chips].map((chip) => chip.label))].join(" · ")}>
      {shown.map((chip) => (
        <StatusBadge key={chip.label} tone={chip.tone}>{chip.label}</StatusBadge>
      ))}
      {more > 0 && <StatusBadge>+{more}</StatusBadge>}
    </span>
  );
}
