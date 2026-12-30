"use client";

import Link from "next/link";

const primary =
  "inline-flex h-10 w-full items-center justify-center rounded-lg bg-white px-3 text-sm text-[#07090D] transition-colors duration-150 hover:bg-[#E7E9ED] active:bg-[#D8DCE2] motion-reduce:transition-none sm:w-auto";
const secondary = "inline-flex h-10 w-full items-center justify-center rounded-lg border border-[#282D35] bg-[#20242B] px-3 text-sm text-[#F8FAFC] transition-colors duration-150 hover:bg-[#1B1F26] disabled:opacity-50 motion-reduce:transition-none sm:w-auto";

export function MyAgentControlRow({
  id,
  enabled,
  running = false,
  pendingAction = null,
  onPause,
  onResume,
  onRunNow,
}: {
  id: string;
  enabled: boolean;
  running?: boolean;
  pendingAction?: "pause" | "resume" | "run" | null;
  onPause: () => void;
  onResume: () => void;
  onRunNow: () => void;
}) {
  const busy = pendingAction != null;
  const runDisabled = busy || running || !enabled;
  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Link href={`/agents/my/${id}`} className={primary} data-action="open">
          Open
        </Link>
        {enabled ? (
          <button type="button" className={secondary} data-action="pause-schedule" disabled={busy} onClick={onPause}>
            {pendingAction === "pause" ? "Pausing…" : "Pause schedule"}
          </button>
        ) : (
          <button type="button" className={secondary} data-action="resume-schedule" disabled={busy} onClick={onResume}>
            {pendingAction === "resume" ? "Resuming…" : "Resume schedule"}
          </button>
        )}
        <button type="button" className={secondary} data-action="run-now" disabled={runDisabled} onClick={onRunNow}>
          {pendingAction === "run" || running ? "Running…" : "Run Now"}
        </button>
        <Link href={`/agents/my/${id}/edit`} className={secondary} data-action="edit">
          Edit
        </Link>
      </div>
      {running ? (
        <p className="text-xs text-muted-foreground">Pausing the schedule does not cancel a run that is already in progress.</p>
      ) : null}
    </div>
  );
}
