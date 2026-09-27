"use client";

import { useSyncExternalStore } from "react";
import { timeAgo } from "@/lib/format";

/** Renders relative time after mount so SSR/client clocks cannot mismatch. */
export function ClientTime({ date, className }: { date: string; className?: string }) {
  const text = useSyncExternalStore(
    () => () => {},
    () => timeAgo(date),
    () => "—",
  );
  return <span className={className}>{text}</span>;
}
