import { Suspense } from "react";
import Link from "next/link";
import { HomeMarkets } from "@/components/home-markets";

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
          Directory of DEXOMO market records. A figure is historical indexed data unless that row says the liquidity is verified live. Missing liquidity stays missing.
        </p>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          The preserved launch form remains at <Link href="/launch">/launch</Link>. Buy, sell, the bonding curve, and graduation stay on the pair page and are not enabled from this directory.
        </p>
      </div>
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
