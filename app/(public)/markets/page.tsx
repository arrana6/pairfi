import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { HomeMarkets } from "@/components/home-markets";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";

export const metadata: Metadata = {
  title: "Markets",
  description: "DEXOMO market directory. Robinhood Chain Discovery and native testnet records stay separate. Missing figures stay missing.",
};

const ACTIONS = [
  { href: "/launchpad", title: "Launchpad", body: "UI preview only. This shell does not deploy a token or add liquidity." },
  { href: "/launch", title: "Existing launch form", body: "Preserved deep link. This directory does not turn contract deployment on." },
  { href: "/agents/pair-builder", title: "Pair Builder", body: "Check whether another quote can use the existing secondary-pair flow." },
  { href: "/creator", title: "Secondary pairs", body: "Open the creator flow for another DEXOMO market on the same token." },
];

export default function MarketsPage() {
  return (
    <div className="space-y-8">
      <div>
        <p className="kicker text-primary">Markets</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">DEXOMO markets</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Native market terminal for DEXOMO records on Robinhood Chain Testnet. A figure is historical indexed data unless that row says the liquidity is verified live. Missing liquidity stays missing.
        </p>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          The preserved launch form remains at <Link href="/launch">/launch</Link>. Buy, sell, the bonding curve, and graduation stay on the pair page and are not enabled from this directory. Pair-page writes stay off in this shell.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <section className="rounded-md border bg-card p-4">
          <h2 className="text-sm font-medium">Robinhood Chain · {ROBINHOOD_CHAIN_ID}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Read-only DEX analytics for indexed pools. Historical indexed data. Open the Terminal overview and screener. They are not native DEXOMO markets.
          </p>
          <Link href="/" className="mt-2 inline-flex text-sm underline-offset-2 hover:underline">Open Terminal</Link>
        </section>
        <section className="rounded-md border bg-card p-4">
          <h2 className="text-sm font-medium">Robinhood Chain Testnet · {ROBINHOOD_TESTNET_CHAIN_ID}</h2>
          <p className="mt-1 text-sm text-muted-foreground">DEXOMO-native records in the directory below. A row here is not a {ROBINHOOD_CHAIN_ID} pool. Open a pair or token from the table.</p>
          <Link href="/pairs" className="mt-2 inline-flex text-sm underline-offset-2 hover:underline">Pairs</Link>
          <span className="px-1.5 text-muted-foreground" aria-hidden="true">·</span>
          <Link href="/agents" className="inline-flex text-sm underline-offset-2 hover:underline">Research in Agents</Link>
          <span className="px-1.5 text-muted-foreground" aria-hidden="true">·</span>
          <Link href="/portfolio" className="inline-flex text-sm underline-offset-2 hover:underline">Portfolio</Link>
        </section>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">Risk: indexed prices and liquidity can be stale or missing. A missing figure stays missing. This directory does not check live reserves and does not submit a swap.</p>
      <div className="grid gap-3 md:grid-cols-3">
        {ACTIONS.map((action) => (
          <Link key={action.href} href={action.href} className="rounded-md border bg-card p-4 hover:border-primary/40">
            <p className="font-medium">{action.title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{action.body}</p>
          </Link>
        ))}
      </div>
      <nav aria-label="Related pages" className="text-sm text-muted-foreground">
        <Link href="/analytics" className="underline-offset-2 hover:underline">Analytics</Link>
        <span className="px-1.5" aria-hidden="true">·</span>
        <Link href="/pairs" className="underline-offset-2 hover:underline">Pairs</Link>
      </nav>
      <Suspense fallback={<p role="status">Loading markets…</p>}><HomeMarkets /></Suspense>
    </div>
  );
}
