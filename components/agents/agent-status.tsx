import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentStatus } from "@/lib/agents/catalog";

const STATUS_CLASS: Record<AgentStatus, string> = {
  live: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  "coming-soon": "border-white/15 bg-white/[0.06] text-[#F8FAFC]",
  "coming-later": "border-white/15 bg-white/5 text-foreground/80",
};

export function AgentStatusBadge({
  status,
  label,
}: {
  status: AgentStatus;
  label: string;
}) {
  return (
    <span
      data-agent-status={status}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider",
        STATUS_CLASS[status],
      )}
    >
      {status === "live" ? null : <Lock className="size-3" aria-hidden />}
      <span>{label}</span>
    </span>
  );
}
