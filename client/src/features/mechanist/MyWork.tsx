import { useEffect, useId, useState } from "react";
import {
  Clock3,
  ListPlus,
  Pause,
  Play,
  Square,
  CheckCircle2,
  RefreshCcw,
  X,
} from "lucide-react";
import {
  dialogClass,
  fieldClass,
  useModal,
} from "../../shared/components/Dialog";
import { PageHeading } from "../../shared/components/ui";
import { tw } from "../../shared/styles/classes";
import { machineRequest, type PlannedJob } from "../ppc/machine-plan-api";
import { WorkCountdown } from "../ppc/WorkCountdown";
import {
  formatDueDay,
  formatPlanDate,
  formatWorkMinutes,
} from "../ppc/work-time";

interface OwnWork {
  revision: number;
  asOf?: string;
  person: { id: string; code: string; name: string };
  machines: { id: string; code: string; type: string; status: string }[];
  jobs: PlannedJob[];
}
type Action = "Start" | "Pause" | "Resume" | "Record" | "Stop" | "Finish";
type Counted = "Record" | "Stop" | "Finish";
/** The most pieces this operation can have done: the batch, or what the operation before has passed on so far. */
const pieceLimit = (job: PlannedJob) =>
  job.readyPieces === undefined
    ? job.pieces - 1
    : Math.min(job.pieces - 1, job.completedPieces + job.readyPieces);
const TITLE: Record<Counted, string> = {
  Record: "Record finished pieces",
  Stop: "Stop and release machine",
  Finish: "Finish operation",
};
const duration = formatWorkMinutes;

function WorkDialog({
  job,
  action,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  job: PlannedJob;
  action: Counted;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (pieces?: number) => void;
}) {
  const [pieces, setPieces] = useState(
    action === "Record"
      ? Math.min(job.completedPieces + 1, pieceLimit(job))
      : job.completedPieces,
  );
  const id = useId(),
    modal = useModal(onClose, busy);
  const limit = pieceLimit(job);
  const counted = action !== "Finish";
  const issue = !counted
    ? ""
    : !Number.isInteger(pieces)
      ? "Enter a whole number of pieces."
      : pieces < job.completedPieces
        ? `At least ${job.completedPieces} are already recorded.`
        : action === "Record" && pieces === job.completedPieces
          ? "Enter more pieces than already recorded."
          : pieces > limit
            ? limit < job.pieces - 1
              ? `Only ${limit} pieces have come through OP ${job.index} so far.`
              : "Use Finish when every piece is done."
            : "";
  return (
    <dialog
      {...modal}
      className={`${dialogClass} max-w-[510px]`}
      aria-labelledby={`${id}-title`}
    >
      <header className="flex items-start justify-between gap-3 border-b border-line pb-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-accent">
            MACHINE WORK
          </p>
          <h2 id={`${id}-title`} className="mt-1 text-xl font-bold">
            {TITLE[action]}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {job.partNo} · OP {job.index + 1} {job.type}
          </p>
        </div>
        <button
          className={tw("icon-button")}
          aria-label="Close"
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="py-5">
        <p className="text-sm text-ink-soft">
          {action === "Record"
            ? "Finished pieces move on to the next operation at once. The work keeps running."
            : action === "Stop"
              ? "Record finished pieces so PPC sees the remaining job. Stopping releases the machine and machinist for other work."
              : job.index === job.steps - 1
                ? "All pieces will move to Quality for inspection. Quality will record the verdict."
                : "All pieces will be marked complete."}
        </p>
        {counted ? (
          <label className="mt-4 block text-sm font-semibold">
            Completed pieces
            <input
              type="number"
              min={job.completedPieces}
              max={limit}
              inputMode="numeric"
              className={`${fieldClass} mt-1.5`}
              value={Number.isNaN(pieces) ? "" : pieces}
              aria-invalid={!!issue}
              aria-describedby={`${id}-pieces`}
              onChange={(event) =>
                setPieces(
                  event.target.value === ""
                    ? Number.NaN
                    : Number(event.target.value),
                )
              }
            />
            <span
              id={`${id}-pieces`}
              className={`mt-1 block text-xs ${issue ? "font-semibold text-danger-ink" : "text-muted"}`}
            >
              {issue ||
                `${job.completedPieces} already recorded · ${job.pieces} total${job.readyPieces !== undefined ? ` · ${job.completedPieces + job.readyPieces} through OP ${job.index}` : ""}`}
            </span>
          </label>
        ) : (
          <p className="mt-4 rounded-xl bg-surface-soft p-3 text-sm font-semibold">
            Review: {job.pieces} of {job.pieces} pieces complete
          </p>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-lg bg-danger-soft p-3 text-sm text-danger-ink"
        >
          {error}
        </p>
      )}
      <footer className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <button
          className={tw("button button-secondary")}
          disabled={busy}
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          className={tw("button button-primary")}
          disabled={busy || !!issue}
          onClick={() => onConfirm(counted ? pieces : undefined)}
        >
          {busy
            ? "Saving…"
            : action === "Record"
              ? "Record pieces"
              : action === "Stop"
                ? "Stop work"
                : "Finish operation"}
        </button>
      </footer>
    </dialog>
  );
}

/** The operation before has not passed on a piece this one has not had yet. */
const waitingForPiece = (job: PlannedJob) => job.readyPieces === 0;

export function MyWorkPage() {
  const [work, setWork] = useState<OwnWork | null>(null);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<{
    job: PlannedJob;
    action: Counted;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const result = await machineRequest<OwnWork>("/my-work");
    setWork(result);
    return result;
  };
  useEffect(() => {
    let live = true;
    machineRequest<OwnWork>("/my-work")
      .then((result) => {
        if (live) setWork(result);
      })
      .catch((failure) => {
        if (live) setError(failure.message);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!confirm) void load().catch(() => {});
    }, 20000);
    return () => window.clearInterval(timer);
  }, [confirm]);
  const act = async (
    job: PlannedJob,
    action: Action,
    completedPieces?: number,
  ) => {
    if (!work || busy) return;
    setBusy(true);
    setError("");
    try {
      // The job's own status guards the action: other work saved meanwhile never refuses it.
      await machineRequest("/my-work/action", "POST", {
        expectedStatus: job.status,
        key: job.key,
        action,
        ...(completedPieces !== undefined ? { completedPieces } : {}),
      });
      await load();
      setConfirm(null);
      setNotice(
        action === "Record"
          ? `${completedPieces} pieces recorded for ${job.partNo}.`
          : `${action} recorded for ${job.partNo}.`,
      );
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : "Could not update work.",
      );
      await load().catch(() => {});
    } finally {
      setBusy(false);
    }
  };
  const jobs =
    work?.jobs
      .filter((job) => job.status !== "Finished")
      .sort((a, b) => {
        const rank = (status: PlannedJob["status"]) =>
          status === "Running" ? 0 : status === "Paused" ? 1 : 2;
        return (
          rank(a.status) - rank(b.status) ||
          (a.startMinutes ?? Number.MAX_SAFE_INTEGER) -
            (b.startMinutes ?? Number.MAX_SAFE_INTEGER)
        );
      }) ?? [];
  const machineName = (id?: string) =>
    work?.machines.find((item) => item.id === id)?.code ?? "Machine unassigned";
  return (
    <>
      <PageHeading
        eyebrow="MECHANIST / SHOP FLOOR"
        title="My machine work"
        description="Start, pause, stop or finish only the operations assigned to you. Running time excludes pauses."
        aside={
          <button
            className={tw("button button-secondary")}
            onClick={() =>
              void load().catch((failure) => setError(failure.message))
            }
          >
            <RefreshCcw size={15} /> Refresh
          </button>
        }
      />
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger-ink"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mb-4 rounded-xl bg-positive-soft p-3 text-sm text-positive-ink"
        >
          {notice}
        </p>
      )}
      {!work ? (
        <p className="p-6 text-muted">Loading your work…</p>
      ) : (
        <>
          <section
            className={`${tw("surface")} mb-5 flex flex-wrap items-center justify-between gap-4 p-4 md:p-5`}
          >
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-accent">
                {work.person.code}
              </p>
              <h2 className="mt-1 text-xl font-bold">{work.person.name}</h2>
            </div>
            <div className="grid grid-cols-2 gap-5 text-center">
              <div>
                <strong className="block text-2xl tabular-nums">
                  {jobs.length}
                </strong>
                <span className="text-xs text-muted">Open jobs</span>
              </div>
              <div>
                <strong className="block text-2xl tabular-nums">
                  {
                    jobs.filter(
                      (job) =>
                        job.status === "Running" || job.status === "Paused",
                    ).length
                  }
                </strong>
                <span className="text-xs text-muted">Active</span>
              </div>
            </div>
          </section>
          <div className="grid gap-4">
            {jobs.map((job) => (
              <article key={job.key} className={`${tw("surface")} p-4 md:p-5`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase text-accent">
                      {machineName(job.machineId)} · OP {job.index + 1} /{" "}
                      {job.steps} · {job.type}
                    </p>
                    <h3 className="mt-1 break-all text-lg font-bold">
                      {job.partNo}
                    </h3>
                    <p className="text-sm text-ink-soft">{job.partName}</p>
                    <p className="mt-1 text-xs text-muted">
                      {job.modelNo} · {job.modelName} · {job.orderCode}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-bold text-accent">
                      {job.status}
                    </span>
                    <WorkCountdown
                      job={job}
                      asOf={work.asOf}
                      className="text-xs font-bold text-positive-ink"
                    />
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm sm:grid-cols-4">
                  <div>
                    <span className="text-xs text-muted">Pieces</span>
                    <strong className="block tabular-nums">
                      {job.completedPieces} / {job.pieces}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-muted">Tentative</span>
                    <strong className="block tabular-nums">
                      {duration(job.remainingMinutes)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-muted">Worked</span>
                    <strong className="block tabular-nums">
                      {duration(job.actualMinutes)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-xs text-muted">Done by</span>
                    <strong className="block tabular-nums">
                      {formatPlanDate(job.finishAt)}
                    </strong>
                    {job.due && (
                      <span className="text-[11px] text-muted">
                        due {formatDueDay(job.due)}
                      </span>
                    )}
                  </div>
                </div>
                {job.blocker && (
                  <p className="mt-3 rounded-lg bg-amber-soft p-3 text-xs font-semibold text-amber-ink">
                    {job.blocker}
                  </p>
                )}
                {job.overrun && (
                  <p className="mt-3 rounded-lg bg-danger-soft p-3 text-xs font-semibold text-danger-ink">
                    Over the time estimate. Record finished pieces so PPC sees
                    the real progress.
                  </p>
                )}
                {!job.blocker && waitingForPiece(job) && (
                  <p className="mt-3 rounded-lg bg-surface-soft p-3 text-xs font-semibold text-ink-soft">
                    Waiting for OP {job.index} to finish a piece.
                  </p>
                )}
                {!job.blocker &&
                  !waitingForPiece(job) &&
                  (job.status === "Queued" || job.status === "Stopped") &&
                  job.startMinutes !== 0 && (
                    <p className="mt-3 rounded-lg bg-surface-soft p-3 text-xs font-semibold text-ink-soft">
                      An earlier scheduled job must clear before this one can
                      start
                      {job.startAt
                        ? ` · planned ${formatPlanDate(job.startAt)}`
                        : ""}
                      .
                    </p>
                  )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {(job.status === "Queued" || job.status === "Stopped") && (
                    <button
                      className={tw("button button-primary")}
                      disabled={
                        busy ||
                        !!job.blocker ||
                        job.startMinutes !== 0 ||
                        waitingForPiece(job)
                      }
                      onClick={() => void act(job, "Start")}
                    >
                      <Play size={15} /> Start
                    </button>
                  )}
                  {job.status === "Running" && (
                    <button
                      className={tw("button button-secondary")}
                      disabled={busy}
                      onClick={() => void act(job, "Pause")}
                    >
                      <Pause size={15} /> Pause
                    </button>
                  )}
                  {job.status === "Paused" && (
                    <button
                      className={tw("button button-primary")}
                      disabled={busy || !!job.blocker || waitingForPiece(job)}
                      onClick={() => void act(job, "Resume")}
                    >
                      <Play size={15} /> Resume
                    </button>
                  )}
                  {(job.status === "Running" || job.status === "Paused") && (
                    <>
                      <button
                        className={tw("button button-secondary")}
                        disabled={
                          busy || pieceLimit(job) <= job.completedPieces
                        }
                        onClick={() => setConfirm({ job, action: "Record" })}
                      >
                        <ListPlus size={15} /> Record pieces
                      </button>
                      <button
                        className={tw("button button-secondary")}
                        disabled={busy}
                        onClick={() => setConfirm({ job, action: "Stop" })}
                      >
                        <Square size={15} /> Stop
                      </button>
                      <button
                        className={tw("button button-primary")}
                        disabled={busy || job.readyPieces !== undefined}
                        title={
                          job.readyPieces !== undefined
                            ? `OP ${job.index} must finish first`
                            : undefined
                        }
                        onClick={() => setConfirm({ job, action: "Finish" })}
                      >
                        <CheckCircle2 size={15} /> Finish
                      </button>
                    </>
                  )}
                </div>
                {(job.status === "Running" || job.status === "Paused") &&
                  job.readyPieces !== undefined && (
                    <p className="mt-2 text-xs text-muted">
                      Finish unlocks once OP {job.index} has finished. Record
                      pieces as they are done.
                    </p>
                  )}
              </article>
            ))}
            {!jobs.length && (
              <section className={`${tw("surface")} p-8 text-center`}>
                <Clock3 className="mx-auto text-muted" size={28} />
                <h2 className="mt-3 font-bold">No open assignments</h2>
                <p className="mt-1 text-sm text-muted">
                  PPC will assign operations to your account in Operation
                  planning.
                </p>
              </section>
            )}
          </div>
        </>
      )}
      {confirm && (
        <WorkDialog
          job={confirm.job}
          action={confirm.action}
          busy={busy}
          error={error}
          onClose={() => {
            setConfirm(null);
            setError("");
          }}
          onConfirm={(pieces) => void act(confirm.job, confirm.action, pieces)}
        />
      )}
    </>
  );
}
