"use client";

import Link from "next/link";

const primary =
  "inline-flex h-10 w-full items-center justify-center rounded-lg bg-[linear-gradient(135deg,oklch(0.74_0.08_228),oklch(0.52_0.11_235))] px-3 text-sm text-primary-foreground sm:w-auto";
const secondary = "inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50 sm:w-auto";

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
