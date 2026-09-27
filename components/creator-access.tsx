"use client";

import Link from "next/link";
import { useCreator } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";

/** Mounted by Portfolio only for its connected on-chain wallet. */
export function CreatorAccess({ wallet }: { wallet: string }) {
  const { data, isError, isLoading, refetch } = useCreator(wallet);
  if (isLoading) {
    return (
      <section aria-label="Creator tools" className="rounded-md border bg-card p-4 text-sm text-muted-foreground">
        Checking creator tools for this wallet…
      </section>
    );
  }
  if (isError) {
    return (
      <section role="alert" aria-label="Creator tools" className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-4">
        <p className="text-sm text-amber-200">Creator tools are temporarily unavailable. Native creator data for this wallet could not be loaded.</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
          <Button asChild variant="outline" size="sm"><Link href="/creator">Creator Dashboard</Link></Button>
        </div>
      </section>
    );
  }
  if (!data || data.wallet.toLowerCase() !== wallet.toLowerCase() || !data.tokens.length) return null;

  return (
    <section aria-label="Creator tools" className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-4">
      <Link href="/creator#my-launches" className="font-medium hover:underline">My Launches <span className="text-muted-foreground">({data.tokens.length})</span></Link>
      <Button asChild variant="outline" size="sm"><Link href="/creator">Creator Dashboard</Link></Button>
    </section>
  );
}
