import { Suspense } from "react";
import Link from "next/link";
import { HomeMarkets } from "@/components/home-markets";

const ACTIONS = [
  { href: "/launch", title: "Launch", body: "Create a PairFi token and its first market." },
  { href: "/agents/pair-builder", title: "Pair Builder", body: "Check whether another quote can use the existing secondary-pair flow." },
  { href: "/creator", title: "Secondary pairs", body: "Open the creator flow for another PairFi market on the same token." },
];

export default function MarketsPage() {
  return (
    <div className="space-y-8">
      <div>
        <p className="kicker text-primary">Markets</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">PairFi markets</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Launch a token, prepare another pair, or open an existing PairFi market. Buy, sell, the bonding curve, and graduation stay on the pair page.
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
      <Suspense fallback={<p role="status">Loading markets…</p>}><HomeMarkets /></Suspense>
    </div>
  );
}
