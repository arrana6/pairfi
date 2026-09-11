"use client";

import { useEffect, useState } from "react";
import { timeAgo } from "@/lib/format";

/** Renders relative time after mount so SSR/client clocks cannot mismatch. */
export function ClientTime({ date, className }: { date: string; className?: string }) {
  const [text, setText] = useState("—");
  useEffect(() => {
    setText(timeAgo(date));
  }, [date]);
  return <span className={className}>{text}</span>;
}
