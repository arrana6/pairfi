import { cn } from "@/lib/utils";
import { isPostGraduationStatus, marketGraduationKind, marketStatusLabel, type GraduationFields } from "@/lib/product/graduation";

type Tone = "neutral" | "green" | "amber" | "red" | "blue" | "violet";

const TONES: Record<Tone, string> = {
  neutral: "bg-white/5 text-muted-foreground border-white/10",
  green: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
  amber: "bg-amber-500/10 text-amber-300 border-amber-500/20",
  red: "bg-rose-500/10 text-rose-300 border-rose-500/20",
  blue: "bg-sky-500/10 text-sky-300 border-sky-500/20",
  violet: "bg-violet-500/10 text-violet-300 border-violet-500/20",
};

const STATUS_TONE: Record<string, { tone: Tone; label: string }> = {
  CREATED: { tone: "neutral", label: "Created" },
  ACTIVE_CURVE: { tone: "blue", label: "Bonding Curve" },
  GRADUATING: { tone: "amber", label: "Graduating" },
  GRADUATED: { tone: "green", label: "Graduated" },
  PAUSED: { tone: "red", label: "Paused" },
  DEPRECATED: { tone: "neutral", label: "Deprecated" },
  PENDING: { tone: "amber", label: "Pending" },
  ACTIVE: { tone: "green", label: "Active" },
  HEALTHY: { tone: "green", label: "Healthy" },
  STALE: { tone: "amber", label: "Stale" },
  DEVIATING: { tone: "amber", label: "Deviating" },
  HALTED: { tone: "red", label: "Halted" },
  UNKNOWN: { tone: "neutral", label: "Unknown" },
  VERIFIED: { tone: "green", label: "Verified" },
  COMMUNITY: { tone: "blue", label: "Community" },
  EXPERIMENTAL: { tone: "amber", label: "Experimental" },
  OPEN: { tone: "red", label: "Open" },
  REVIEW: { tone: "amber", label: "Review" },
  RESOLVED: { tone: "green", label: "Resolved" },
  DISMISSED: { tone: "neutral", label: "Dismissed" },
  INFO: { tone: "blue", label: "Info" },
  WARNING: { tone: "amber", label: "Warning" },
  CRITICAL: { tone: "red", label: "Critical" },
  BUY: { tone: "green", label: "Buy" },
  SELL: { tone: "red", label: "Sell" },
  CURVE: { tone: "blue", label: "Curve" },
  AMM: { tone: "violet", label: "AMM" },
  V4: { tone: "green", label: "V4" },
  DRAFT: { tone: "neutral", label: "Draft" },
  PENDING_SIGNATURES: { tone: "amber", label: "Awaiting signatures" },
  QUEUED: { tone: "blue", label: "Queued" },
  EXECUTED: { tone: "green", label: "Executed" },
  CANCELLED: { tone: "neutral", label: "Cancelled" },
};

const TYPE_LABEL: Record<string, string> = {
  CRYPTO: "Crypto",
  STABLECOIN: "Stablecoin",
  STOCK_TOKEN: "Stock Token",
  ETF: "ETF",
  COMMODITY: "Commodity",
  RWA: "RWA",
  FAN_TOKEN: "Fan Token",
  OTHER: "Other",
};

export function assetTypeLabel(type: string) {
  return TYPE_LABEL[type] ?? type;
}

export function StatusBadge({
  status,
  className,
  label,
  graduationKind,
}: {
  status: string;
  className?: string;
  label?: string;
  graduationKind?: string | null;
}) {
  const meta = STATUS_TONE[status] ?? { tone: "neutral" as Tone, label: status };
  const resolved = label ?? (marketStatusLabel(status, graduationKind) || meta.label);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide",
        TONES[meta.tone],
        className,
      )}
    >
      {resolved}
    </span>
  );
}

export function MarketStatusBadge({ market, className }: { market: GraduationFields; className?: string }) {
  const kind = marketGraduationKind(market);
  const showArchitecture =
    (market.status === "PAUSED" || market.status === "DEPRECATED") &&
    isPostGraduationStatus(market.status) &&
    (kind === "V4" || kind === "V2");
  if (showArchitecture) {
    return (
      <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
        <StatusBadge status={market.status} />
        <StatusBadge status="GRADUATED" graduationKind={kind} />
      </span>
    );
  }
  return <StatusBadge status={market.status} graduationKind={kind} className={className} />;
}

export function Pill({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: Tone; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium", TONES[tone], className)}>
      {children}
    </span>
  );
}
