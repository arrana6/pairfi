"use client";

import Link from "next/link";
import { ArrowRight, ArrowLeftRight, LineChart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PairCard, RelativeWinnerCard } from "@/components/pair-card";
import { TokenAvatar } from "@/components/token-avatar";
import { StatusBadge, assetTypeLabel } from "@/components/status-badge";
import { PairExamples } from "@/components/pair-examples";
import { DiscoveryNav } from "@/components/discovery-nav";
import { HomeMarkets } from "@/components/home-markets";
import { RelativeFormulaPreview } from "@/components/relative-performance";
import { useMarkets, useStats } from "@/hooks/use-api";
import { formatCount, formatUsd } from "@/lib/format";
import { BRAND } from "@/lib/product/catalog";
import type { Stats } from "@/lib/api/types";

export function HomeView({ initial }: { initial?: Stats }) {
  const { data, isLoading, isError } = useStats(initial);
  const { data: performers } = useMarkets({ sort: "gainers" });
  const { data: curve } = useMarkets({ status: "ACTIVE_CURVE", sort: "trending" });
  const { data: graduated } = useMarkets({ status: "GRADUATED", sort: "volume" });

  return (
    <div className="space-y-14">
      <section className="relative overflow-hidden rounded-lg border bg-grid px-6 py-14 md:px-12 md:py-20">
        <p className="kicker text-primary">{BRAND.name}</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold leading-[1.05] tracking-tight md:text-6xl">{titleCase(BRAND.line)}</h1>
        <p className="mt-4 text-sm font-medium uppercase tracking-[0.18em] text-muted-foreground">{BRAND.thesis}</p>
        <p className="mt-5 max-w-2xl text-base text-muted-foreground md:text-lg">
          Launch a token against a verified quote asset. Discover, rank and analyze the market as a pair — not as a standalone ticker.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href="/launch">
              <ArrowLeftRight className="size-4" /> Launch a pair
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/markets">
              <LineChart className="size-4" /> Explore markets
            </Link>
          </Button>
        </div>
        <dl className="mt-12 grid grid-cols-2 gap-6 md:grid-cols-4">
          <Metric label="24h volume" value={data ? formatUsd(data.totals.volume24hUsd) : undefined} />
          <Metric label="Total liquidity" value={data ? formatUsd(data.totals.tvlUsd) : undefined} />
          <Metric label="Markets" value={data ? formatCount(data.totals.markets) : undefined} />
          <Metric label="Quote assets" value={data ? formatCount(data.totals.quoteAssets) : undefined} />
        </dl>
      </section>

      <HomeMarkets />

      {isError && !data && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          Market data is temporarily unavailable. Live providers or the indexer may be offline; on-chain state is unaffected. PairFi does not substitute demo numbers.
        </div>
      )}

      <DiscoveryNav />
      <PairExamples />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <Section title="Trending pairs" href="/markets?board=trending&sort=trending" description="Ranked by volume growth, liquidity, unique traders and relative performance — not price alone.">
          <CardGrid loading={isLoading && !data} items={data?.trending} render={(m) => <PairCard key={m.pairId} market={m} />} empty="No markets yet. Be the first to launch one." />
        </Section>
        <div className="space-y-4">
          <h2 className="text-xl font-semibold tracking-tight">How relative performance works</h2>
          <RelativeFormulaPreview />
        </div>
      </div>

      <Section title="Biggest relative winners" href="/markets?sort=relative" description="Token return minus quote asset return over 24 hours.">
        <CardGrid loading={isLoading && !data} items={data?.relativeWinners} render={(m) => <RelativeWinnerCard key={m.pairId} market={m} />} empty="Relative performance appears once markets have 24h of price history." />
      </Section>

      <div className="grid gap-10 lg:grid-cols-2">
        <Section title="New pairs" href="/markets?board=new&sort=new">
          <CardGrid cols={2} loading={isLoading && !data} items={data?.newMarkets.slice(0, 4)} render={(m) => <PairCard key={m.pairId} market={m} />} empty="No markets yet." />
        </Section>
        <Section title="Top performers" href="/markets?board=performers&sort=gainers">
          <CardGrid cols={2} loading={!performers} items={performers?.markets.slice(0, 4)} render={(m) => <PairCard key={m.pairId} market={m} />} empty="No 24h movers yet." />
        </Section>
      </div>

      <div className="grid gap-10 lg:grid-cols-2">
        <Section title="Bonding-curve markets" href="/markets?board=curve&status=ACTIVE_CURVE" description="Still collecting quote reserves toward graduation.">
          <CardGrid cols={2} loading={!curve} items={curve?.markets.slice(0, 4)} render={(m) => <PairCard key={m.pairId} market={m} />} empty="No bonding-curve markets in the current catalog." />
        </Section>
        <Section title="Graduated markets" href="/markets?board=graduated&status=GRADUATED" description="Graduated to external liquidity after hitting the graduation target.">
          <CardGrid cols={2} loading={!graduated} items={graduated?.markets.slice(0, 4)} render={(m) => <PairCard key={m.pairId} market={m} />} empty="No graduated markets in the current catalog." />
        </Section>
      </div>

      <Section title="Popular quote assets" href="/pairs" description="Every quote asset comes from the on-chain Asset Registry and is identified by contract address, never by ticker alone.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {isLoading && !data && Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
          {data?.popularQuotes.map((a) => (
            <Link key={a.address} href={`/assets/${a.address}`} className="flex flex-col gap-3 rounded-md border bg-card p-4 hover:border-primary/40">
              <div className="flex items-center gap-2">
                <TokenAvatar symbol={a.symbol} size={28} />
                <div>
                  <p className="font-semibold">{a.symbol}</p>
                  <p className="text-[11px] text-muted-foreground">{assetTypeLabel(a.type)}</p>
                </div>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">{a.marketCount} markets</span>
                <StatusBadge status={a.verificationLevel} />
              </div>
            </Link>
          ))}
          {data && data.popularQuotes.length === 0 && <p className="col-span-full text-sm text-muted-foreground">No active quote assets in the registry yet.</p>}
        </div>
      </Section>

      <section className="rounded-lg border bg-card p-6 md:p-10">
        <div className="grid gap-8 md:grid-cols-3">
          <Thesis title="Anything can become a quote." body="Verified crypto, Stock Tokens, gold and other RWAs are registered on-chain with a canonical contract address, oracle and status. Creators pick from that registry — never an arbitrary address." />
          <Thesis title="Every pair can become a market." body="A launch deploys a fixed-supply token and a bonding curve denominated in the chosen quote asset. When the graduation target is reached, reserves migrate to external liquidity with permanently locked principal." />
          <Thesis title="The pair is the product." body="Markets are ranked, charted and analyzed as relationships: token return minus quote return, correlation, narrative indices and quote-asset health, all from indexed on-chain data." />
        </div>
      </section>
    </div>
  );
}

function titleCase(line: string) {
  return line
    .toLowerCase()
    .split(". ")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(". ");
}

function Metric({ label, value }: { label: string; value?: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="tabular mt-1 text-2xl font-semibold">{value ?? <Skeleton className="h-7 w-24" />}</dd>
    </div>
  );
}

function Section({ title, href, description, children }: { title: string; href?: string; description?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {href && (
          <Link href={href} className="flex shrink-0 items-center gap-1 text-sm text-primary hover:underline">
            View all <ArrowRight className="size-3.5" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

function CardGrid<T>({ loading, items, render, empty, cols = 3 }: { loading: boolean; items?: T[]; render: (item: T) => React.ReactNode; empty: string; cols?: 2 | 3 }) {
  const grid = cols === 2 ? "grid gap-3 md:grid-cols-2" : "grid gap-3 md:grid-cols-2 xl:grid-cols-3";
  if (loading) {
    return (
      <div className={grid}>
        {Array.from({ length: cols * 2 }).map((_, i) => (
          <Skeleton key={i} className="h-36" />
        ))}
      </div>
    );
  }
  if (!items || items.length === 0) {
    return <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">{empty}</div>;
  }
  return <div className={grid}>{items.map(render)}</div>;
}

function Thesis({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
    </div>
  );
}
