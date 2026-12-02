import Link from "next/link";
import type { Market } from "@/lib/api/types";
import { PairAvatar } from "@/components/token-avatar";
import { MarketStatusBadge } from "@/components/status-badge";
import { PairTicker } from "@/components/pair-identity";
import { formatPercent, formatUsd, trendClass } from "@/lib/format";
import { ClientTime } from "@/components/client-time";
import { relativeFromMarket } from "@/lib/product/relative";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

export function PairCard({ market: m, showRelative = true, className }: { market: Market; showRelative?: boolean; className?: string }) {
  const legs = relativeFromMarket(m);
  const onCurve = m.status === "ACTIVE_CURVE" || m.status === "GRADUATING";

  return (
    <Link
      href={`/pairs/${m.pairId}`}
      className={cn(
        "group flex flex-col gap-3 rounded-md border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-card/80",
        m.flagged && "border-amber-500/30",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <PairAvatar base={m.base.symbol} quote={m.quote.symbol} baseLogo={m.base.logoUrl} size={36} />
        <div className="min-w-0 flex-1">
          <p className="kicker">Pair</p>
          <div className="flex flex-wrap items-center gap-2">
            <PairTicker base={m.base.symbol} quote={m.quote.symbol} size="md" />
            <span className={cn("text-[10px] font-medium uppercase tracking-wider", m.isPrimary ? "text-[#F8FAFC]" : "text-muted-foreground")}>
              {m.isPrimary ? "Primary" : "Secondary"}
            </span>
          </div>
          <p className="truncate text-xs text-muted-foreground">{m.base.name}</p>
        </div>
        <div className="text-right">
          <p className="tabular text-base font-semibold">{formatUsd(m.priceUsd, false)}</p>
          <p className={cn("tabular text-xs", trendClass(m.change24h))}>{m.change24h === null ? "—" : formatPercent(m.change24h, 1)}</p>
        </div>
      </div>

      {showRelative ? (
        <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
          <MiniStat label={m.base.symbol} value={legs.tokenReturn === null ? "—" : formatPercent(legs.tokenReturn, 1)} valueClass={trendClass(legs.tokenReturn)} />
          <MiniStat label={m.quote.symbol} value={legs.quoteReturn === null ? "—" : formatPercent(legs.quoteReturn, 1)} valueClass={trendClass(legs.quoteReturn)} />
          <MiniStat label="Relative" value={legs.relativeReturn === null ? "—" : formatPercent(legs.relativeReturn, 1)} valueClass={trendClass(legs.relativeReturn)} highlight />
        </div>
      ) : null}

      <div className="grid grid-cols-3 gap-2 text-xs">
        <Stat label="Volume" value={formatUsd(m.volume24hUsd)} />
        <Stat label="Liquidity" value={formatUsd(m.liquidityUsd)} />
        <Stat label="Created" value={<ClientTime date={m.createdAt} />} />
      </div>

      <div className="flex items-center justify-between gap-2">
        <MarketStatusBadge market={m} />
        {onCurve ? (
          <div className="flex flex-1 items-center gap-2">
            <Progress value={Math.round(m.graduationProgress * 100)} className="h-1" />
            <span className="tabular text-[10px] text-muted-foreground">{Math.round(m.graduationProgress * 100)}%</span>
          </div>
        ) : (
          <span className="text-[10px] text-muted-foreground">Health {m.health}/100</span>
        )}
      </div>
    </Link>
  );
}

function Stat({ label, value, valueClass }: { label: string; value: React.ReactNode; valueClass?: string }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("tabular font-medium", valueClass)}>{value}</p>
    </div>
  );
}

function MiniStat({ label, value, valueClass, highlight }: { label: string; value: string; valueClass?: string; highlight?: boolean }) {
  return (
    <div className={cn("rounded border px-1.5 py-1.5", highlight && "border-primary/35 bg-primary/10")}>
      <p className="truncate text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("tabular font-semibold", valueClass)}>{value}</p>
    </div>
  );
}

export function RelativeWinnerCard({ market: m }: { market: Market }) {
  const legs = relativeFromMarket(m);
  return (
    <Link href={`/pairs/${m.pairId}`} className="flex flex-col gap-3 rounded-md border bg-card p-4 hover:border-primary/40">
      <div className="flex items-center gap-3">
        <PairAvatar base={m.base.symbol} quote={m.quote.symbol} baseLogo={m.base.logoUrl} size={32} />
        <div className="min-w-0">
          <p className="kicker">Pair</p>
          <PairTicker base={m.base.symbol} quote={m.quote.symbol} size="sm" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        <MiniStat label={m.base.symbol} value={formatPercent(legs.tokenReturn, 1)} valueClass={trendClass(legs.tokenReturn)} />
        <MiniStat label={m.quote.symbol} value={formatPercent(legs.quoteReturn, 1)} valueClass={trendClass(legs.quoteReturn)} />
        <MiniStat label="Relative" value={formatPercent(legs.relativeReturn, 1)} valueClass={trendClass(legs.relativeReturn)} highlight />
      </div>
    </Link>
  );
}
