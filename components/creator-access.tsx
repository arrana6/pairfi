"use client";

import Link from "next/link";
import { useCreator } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";

/** Mounted by Portfolio only for its connected on-chain wallet. */
export function CreatorAccess({ wallet }: { wallet: string }) {
  const { data, isError } = useCreator(wallet);
  if (isError || data?.wallet.toLowerCase() !== wallet.toLowerCase() || !data.tokens.length) return null;

  return (
    <section aria-label="Creator tools" className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-4">
      <Link href="/creator#my-launches" className="font-medium hover:underline">My Launches <span className="text-muted-foreground">({data.tokens.length})</span></Link>
      <Button asChild variant="outline" size="sm"><Link href="/creator">Creator Dashboard</Link></Button>
    </section>
  );
}
