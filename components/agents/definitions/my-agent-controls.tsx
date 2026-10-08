"use client";

import Link from "next/link";

const primary =
  "inline-flex h-10 w-full items-center justify-center rounded-lg bg-[linear-gradient(135deg,oklch(0.74_0.08_228),oklch(0.52_0.11_235))] px-3 text-sm text-primary-foreground sm:w-auto";
const secondary = "inline-flex h-10 w-full items-center justify-center rounded-lg border px-3 text-sm disabled:opacity-50 sm:w-auto";

export function MyAgentControlRow({
  id,
  enabled,
  pendingAction = null,
  onPause,
  onResume,
  onRunNow,
}: {
  id: string;
  enabled: boolean;
  pendingAction?: "pause" | "resume" | "run" | null;
  onPause: () => void;
  onResume: () => void;
  onRunNow: () => void;
}) {
  const busy = pendingAction != null;
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <Link href={`/agents/my/${id}`} className={primary} data-action="open">
        Open
      </Link>
      {enabled ? (
        <button type="button" className={secondary} data-action="pause" disabled={busy} onClick={onPause}>
          {pendingAction === "pause" ? "Pausing…" : "Pause"}
        </button>
      ) : (
        <button type="button" className={secondary} data-action="resume" disabled={busy} onClick={onResume}>
          {pendingAction === "resume" ? "Resuming…" : "Resume"}
        </button>
      )}
      <button type="button" className={secondary} data-action="run-now" disabled={busy} onClick={onRunNow}>
        {pendingAction === "run" ? "Running…" : "Run Now"}
      </button>
      <Link href={`/agents/my/${id}/edit`} className={secondary} data-action="edit">
        Edit
      </Link>
    </div>
  );
}
