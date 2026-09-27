"use client";

import Link from "next/link";
import { useCreator } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";

/** Creator tools follow the active on-chain wallet only. Google/email identity is never the authority. */
export function CreatorAccountLinks({ wallet, onNavigate }: { wallet: string; onNavigate?: () => void }) {
  const { data, isError, isLoading } = useCreator(wallet);
  const owned = Boolean(data && data.wallet.toLowerCase() === wallet.toLowerCase() && data.tokens.length > 0);
  if (isLoading) return <p className="text-xs text-muted-foreground">Checking creator tools for this wallet…</p>;
  if (isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-xs text-amber-300">Creator tools are temporarily unavailable for this wallet.</p>
        <Button variant="outline" className="w-full" asChild>
          <Link href="/creator" onClick={onNavigate}>Creator Dashboard</Link>
        </Button>
      </div>
    );
  }
  if (!owned) return null;
  return (
    <div className="grid grid-cols-2 gap-2">
      <Button variant="outline" asChild>
        <Link href="/creator#my-launches" onClick={onNavigate}>My Launches</Link>
      </Button>
      <Button variant="outline" asChild>
        <Link href="/creator" onClick={onNavigate}>Creator Dashboard</Link>
      </Button>
    </div>
  );
}
