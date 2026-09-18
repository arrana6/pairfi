"use client";

import Link from "next/link";
import type { MarketPassport } from "@/lib/discovery/passport";
import { UNAVAILABLE } from "@/lib/discovery/passport";
import { pairGraphHref } from "@/lib/discovery/graph-model";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill } from "@/components/status-badge";
import { ClientTime } from "@/components/client-time";
import { formatCount, formatQuotePrice, formatUsd } from "@/lib/format";

function Fact({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="mt-1 text-sm font-medium break-all">{children}</div>
    </div>
  );
}

function Unavailable({ reason }: { reason: string }) {
  return <span className="font-normal text-muted-foreground">{reason}</span>;
}

function priceDisplay(passport: MarketPassport) {
  if (passport.metrics.priceUsd) return formatUsd(passport.metrics.priceUsd, false);
  if (passport.metrics.priceQuote) return formatQuotePrice(passport.metrics.priceQuote, passport.quote.displaySymbol);
  return <Unavailable reason={passport.metrics.unavailable.price ?? UNAVAILABLE.INSUFFICIENT} />;
}

function liquidityDisplay(passport: MarketPassport) {
  if (passport.metrics.liquidityUsd) return formatUsd(passport.metrics.liquidityUsd);
  if (passport.metrics.liquidity) return passport.metrics.liquidity;
  return <Unavailable reason={passport.metrics.unavailable.liquidity ?? UNAVAILABLE.NO_LIQUIDITY} />;
}

function volumeDisplay(passport: MarketPassport) {
  if (passport.metrics.volume24hUsd) return formatUsd(passport.metrics.volume24hUsd);
  if (passport.metrics.volume24hQuote) {
    return formatQuotePrice(passport.metrics.volume24hQuote, passport.quote.displaySymbol);
  }
  if (!passport.metrics.hasTrades) return <Unavailable reason={UNAVAILABLE.NO_TRADES} />;
  return <Unavailable reason={passport.metrics.unavailable.volume ?? UNAVAILABLE.INSUFFICIENT} />;
}

function classificationTone(classification: string): "green" | "violet" | "blue" {
  if (classification === "PAIRFI_NATIVE") return "green";
  if (classification === "UNISWAP_V4") return "violet";
  return "blue";
}

export function PairPassport({
  passport,
  compact = false,
}: {
  passport: MarketPassport;
  compact?: boolean;
}) {
  const id = passport.identity;
  const m = passport.metrics;
  const pairFi = passport.pairFi;

  return (
    <div data-pair-passport className="flex flex-col gap-4">
      <section data-passport-identity className="space-y-2">
        <p className="kicker">Pair Passport</p>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold tracking-tight md:text-2xl">{id.pair}</h2>
          <Pill tone={classificationTone(id.classification)}>
            {id.classificationLabel}
          </Pill>
          <span className="sr-only" data-classification-code>
            {id.classification}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {id.venueName} · {passport.chain.name} · {passport.chain.id} ·{" "}
          {id.launchedByPairFi ? "PairFi-native market" : "External venue — not launched by PairFi"}
        </p>
        <div className="flex flex-wrap gap-1.5" data-passport-status>
          {passport.statusIndicators.map((s) => (
            <Pill key={s.id} tone={s.id === "external_venue" ? "blue" : s.id === "pairfi_native" ? "green" : "neutral"}>
              {s.label}
            </Pill>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">{passport.sourceVerificationDisclaimer}</p>
        <Link
          href={pairGraphHref(passport.token.address, "discovery")}
          className="inline-flex text-xs text-primary hover:underline"
        >
          View Pair Graph
        </Link>
      </section>

      <section
        data-passport-metrics
        className="grid grid-cols-2 gap-3 md:grid-cols-4"
      >
        <div data-passport-price className="rounded-md border bg-card p-3">
          <Fact label="Price">{priceDisplay(passport)}</Fact>
        </div>
        <div data-passport-liquidity className="rounded-md border bg-card p-3">
          <Fact label="Liquidity">{liquidityDisplay(passport)}</Fact>
        </div>
        <div className="rounded-md border bg-card p-3">
          <Fact label="24h volume">{volumeDisplay(passport)}</Fact>
        </div>
        <div className="rounded-md border bg-card p-3">
          <Fact label="Trades">
            {m.hasTrades ? (
              <span className="tabular">{formatCount(m.tradeCount)}</span>
            ) : (
              <Unavailable reason={UNAVAILABLE.NO_TRADES} />
            )}
          </Fact>
        </div>
      </section>

      <section data-passport-venue className="grid gap-3 rounded-md border bg-card p-3 md:grid-cols-3">
        <Fact label="Venue">{id.classificationLabel}</Fact>
        <Fact label="Chain">
          {passport.chain.name} · {passport.chain.id}
        </Fact>
        <Fact label="Market age">
          <ClientTime date={id.createdAt} />
        </Fact>
        <Fact label="Created">
          Block {id.createdBlock} · {id.createdAt}
        </Fact>
        <Fact label="Classification">
          <span data-venue-classification={id.classification}>{id.classification}</span>
        </Fact>
        <Fact label="Origin">{id.launchedByPairFi ? "PairFi-native" : "External venue"}</Fact>
      </section>

      <section data-passport-contracts className="grid gap-3 rounded-md border bg-card p-3 md:grid-cols-2">
        <Fact label="Token contract">
          <ExplorerLink value={id.tokenContract} kind="token" full chainId={passport.chain.id} />
        </Fact>
        <Fact label="Quote contract">
          <ExplorerLink value={id.quoteContract} kind="token" full chainId={passport.chain.id} />
        </Fact>
        <Fact label={id.poolIdentityKind === "poolAddress" ? "Pool address" : "Pool ID"}>
          <ExplorerLink
            value={id.poolAddress && id.poolIdentityKind === "poolAddress" ? id.poolAddress : id.poolId}
            kind={passport.explorer.poolCopyKind === "address" ? "address" : "bytes32"}
            full
            chainId={passport.chain.id}
          />
        </Fact>
        {id.feeTier != null && <Fact label="Fee tier">{id.feeTier}</Fact>}
      </section>

      {!compact && (
        <section data-passport-token className="grid gap-3 md:grid-cols-2">
          <div className="rounded-md border bg-card p-3">
            <p className="mb-2 text-[11px] uppercase tracking-wider text-muted-foreground">Token</p>
            <div className="space-y-2 text-sm">
              <Fact label="Name">{passport.token.displayName}</Fact>
              <Fact label="Symbol">{passport.token.displaySymbol}</Fact>
              <Fact label="Decimals">{passport.token.decimals ?? <Unavailable reason={UNAVAILABLE.INSUFFICIENT} />}</Fact>
              <Fact label="Total supply">
                {passport.token.totalSupply ?? <Unavailable reason={UNAVAILABLE.INSUFFICIENT} />}
              </Fact>
              <Fact label="Source">{passport.token.sourceVerification}</Fact>
              {passport.token.canonical && (
                <Fact label="Canonical">
                  {passport.token.canonical.id} · {passport.token.canonical.label}
                </Fact>
              )}
            </div>
          </div>
          <div className="rounded-md border bg-card p-3">
            <p className="mb-2 text-[11px] uppercase tracking-wider text-muted-foreground">Quote</p>
            <div className="space-y-2 text-sm">
              <Fact label="Name">{passport.quote.displayName}</Fact>
              <Fact label="Symbol">{passport.quote.displaySymbol}</Fact>
              <Fact label="Decimals">{passport.quote.decimals ?? <Unavailable reason={UNAVAILABLE.INSUFFICIENT} />}</Fact>
              <Fact label="Total supply">
                {passport.quote.totalSupply ?? <Unavailable reason={UNAVAILABLE.INSUFFICIENT} />}
              </Fact>
              <Fact label="Source">{passport.quote.sourceVerification}</Fact>
              {passport.quote.canonical && (
                <Fact label="Canonical">
                  {passport.quote.canonical.id} · {passport.quote.canonical.label}
                </Fact>
              )}
            </div>
          </div>
        </section>
      )}

      <section data-passport-activity className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-md border bg-card p-3">
          <Fact label="Buys">
            {m.hasTrades ? formatCount(m.buyCount) : <Unavailable reason={UNAVAILABLE.NO_TRADES} />}
          </Fact>
        </div>
        <div className="rounded-md border bg-card p-3">
          <Fact label="Sells">
            {m.hasTrades ? formatCount(m.sellCount) : <Unavailable reason={UNAVAILABLE.NO_TRADES} />}
          </Fact>
        </div>
        <div className="rounded-md border bg-card p-3">
          <Fact label="Unique traders">
            {m.uniqueTraders != null ? (
              formatCount(m.uniqueTraders)
            ) : (
              <Unavailable reason={m.unavailable.uniqueTraders ?? UNAVAILABLE.NO_UNIQUE_TRADERS} />
            )}
          </Fact>
        </div>
        <div className="rounded-md border bg-card p-3">
          <Fact label="24h change">
            {m.priceChange24hPct != null ? (
              <span className="tabular">{m.priceChange24hPct}%</span>
            ) : (
              <Unavailable reason={UNAVAILABLE.NO_PRICE_CHANGE} />
            )}
          </Fact>
        </div>
      </section>

      {pairFi?.applicable && (
        <section data-passport-pairfi className="space-y-3 rounded-md border bg-card p-3">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">PairFi-native</p>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
            <Fact label="Creator">
              {pairFi.creator ? <ExplorerLink value={pairFi.creator} kind="address" chainId={46630} /> : <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}
            </Fact>
            <Fact label="Pair ID">
              {pairFi.pairId ? <ExplorerLink value={pairFi.pairId} kind="bytes32" full chainId={46630} /> : <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}
            </Fact>
            <Fact label="Market role">{pairFi.role ?? <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}</Fact>
            <Fact label="Bonding curve">
              {pairFi.bondingCurve ? (
                <ExplorerLink value={pairFi.bondingCurve} kind="address" chainId={46630} />
              ) : (
                <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />
              )}
            </Fact>
            <Fact label="Curve progress">
              {pairFi.bondingCurveProgress ?? <Unavailable reason={UNAVAILABLE.INSUFFICIENT} />}
            </Fact>
            <Fact label="Graduation target">
              {pairFi.graduationTarget ?? <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}
            </Fact>
            <Fact label="Graduation status">
              {pairFi.graduationStatus ?? <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}
            </Fact>
            <Fact label="Creator fee">
              {pairFi.creatorFeeBps != null ? `${pairFi.creatorFeeBps} bps` : <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}
            </Fact>
            <Fact label="Protocol fee">
              {pairFi.protocolFeeBps != null ? `${pairFi.protocolFeeBps} bps` : <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}
            </Fact>
            <Fact label="Post-grad venue">
              {pairFi.postGradVenue ?? <Unavailable reason={UNAVAILABLE.NOT_INDEXED} />}
            </Fact>
          </div>
        </section>
      )}

      <section data-passport-related className="space-y-2">
        <h3 className="text-sm font-semibold">Related markets</h3>
        {passport.relatedMarkets.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            No other discovered markets for this asset yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
                  <th>Pair</th>
                  <th>Venue</th>
                  <th className="!text-right">Price</th>
                  <th className="!text-right">Liquidity</th>
                  <th className="!text-right">Volume</th>
                </tr>
              </thead>
              <tbody>
                {passport.relatedMarkets.map((rel) => (
                  <tr key={rel.marketKey} className="border-t hover:bg-white/[0.02]">
                    <td className="px-3 py-2">
                      <Link href={rel.href} className="font-medium hover:underline">
                        {rel.pair}
                      </Link>
                    </td>
                    <td className="px-3">
                      <Pill tone={classificationTone(rel.classification)}>{rel.classificationLabel}</Pill>
                    </td>
                    <td className="tabular px-3 text-right">
                      {rel.priceUsd ? formatUsd(rel.priceUsd, false) : rel.priceQuote ?? "—"}
                    </td>
                    <td className="tabular px-3 text-right">
                      {rel.liquidityUsd ? formatUsd(rel.liquidityUsd) : rel.liquidity ?? "—"}
                    </td>
                    <td className="tabular px-3 text-right">
                      {rel.volume24hUsd ? formatUsd(rel.volume24hUsd) : rel.volume24hQuote ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p data-passport-future className="text-[11px] text-muted-foreground">
        Future Passport enrichment (not indexed for this market): {passport.futureEnrichment.join(", ")}.
      </p>
    </div>
  );
}
