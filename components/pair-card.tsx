import Link from "next/link";
import type { Market } from "@/lib/api/types";
import { PairAvatar } from "@/components/token-avatar";
import { StatusBadge } from "@/components/status-badge";
import { formatPercent, formatUsd, trendClass } from "@/lib/format";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

export function PairCard({ market: m, showRelative = true, className }: { market: Market; showRelative?: boolean; className?: string }) {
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
          <div className="flex items-center gap-2">
            <h3 className="truncate font-semibold tracking-tight">
              {m.base.symbol} <span className="text-muted-foreground">/</span> {m.quote.symbol}
            </h3>
          </div>
          <p className="truncate text-xs text-muted-foreground">{m.base.name}</p>
        </div>
        <div className="text-right">
          <p className={cn("tabular text-base font-semibold", trendClass(m.change24h))}>{m.change24h === null ? "—" : formatPercent(m.change24h, 1)}</p>
          <p className="tabular text-xs text-muted-foreground">{formatUsd(m.priceUsd)}</p>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs">
        <Stat label="Volume" value={formatUsd(m.volume24hUsd)} />
        <Stat label="Liquidity" value={formatUsd(m.liquidityUsd)} />
        {showRelative ? (
          <Stat label={`vs ${m.quote.symbol}`} value={m.relative24h === null ? "—" : formatPercent(m.relative24h, 1)} valueClass={trendClass(m.relative24h)} />
        ) : (
          <Stat label="Mkt cap" value={formatUsd(m.marketCapUsd)} />
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <StatusBadge status={m.status} />
        {m.status === "ACTIVE_CURVE" || m.status === "GRADUATING" ? (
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

function Stat({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("tabular font-medium", valueClass)}>{value}</p>
    </div>
  );
}

export function RelativeWinnerCard({ market: m }: { market: Market }) {
  return (
    <Link href={`/pairs/${m.pairId}`} className="flex flex-col gap-3 rounded-md border bg-card p-4 hover:border-primary/40">
      <div className="flex items-center gap-3">
        <PairAvatar base={m.base.symbol} quote={m.quote.symbol} baseLogo={m.base.logoUrl} size={32} />
        <h3 className="font-semibold">
          {m.base.symbol} <span className="text-muted-foreground">vs</span> {m.quote.symbol}
        </h3>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded bg-white/[0.03] p-2">
          <p className="text-muted-foreground">{m.base.symbol}</p>
          <p className={cn("tabular font-semibold", trendClass(m.change24h))}>{formatPercent(m.change24h, 1)}</p>
        </div>
        <div className="rounded bg-white/[0.03] p-2">
          <p className="text-muted-foreground">{m.quote.symbol}</p>
          <p className={cn("tabular font-semibold", trendClass(m.quoteChange24h))}>{formatPercent(m.quoteChange24h, 1)}</p>
        </div>
        <div className="rounded border border-primary/30 bg-primary/10 p-2">
          <p className="text-muted-foreground">Relative</p>
          <p className={cn("tabular font-semibold", trendClass(m.relative24h))}>{formatPercent(m.relative24h, 1)}</p>
        </div>
      </div>
    </Link>
  );
}
