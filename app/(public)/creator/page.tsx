"use client";

import { activeChain } from "@/lib/chain/config";

import Link from "next/link";
import { useAccount, useReadContracts } from "wagmi";
import type { Address } from "viem";
import { BondingCurveAbi } from "@/lib/abis";
import { activeChain } from "@/lib/chain/config";
import { useCreator, type Creator } from "@/hooks/use-api";
import { useTransaction } from "@/hooks/use-transaction";
import { TokenAvatar } from "@/components/token-avatar";
import { TransactionStatus } from "@/components/transaction-status";
import { WalletButton } from "@/components/wallet-button";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill, MarketStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatTokenAmount } from "@/lib/format";

export default function CreatorPage() {
  const { address, isConnected } = useAccount();
<<<<<<< HEAD
  const { data, isLoading, isError, refetch } = useCreator(isConnected ? address : undefined);
=======
  const { data, refetch } = useCreator(address);
  const tx = useTransaction();
  const curves = data?.tokens.flatMap((t) => t.markets.map((m) => ({ ...m, token: t.symbol, tokenAddress: t.address }))) ?? [];
  const reads = useReadContracts({
    contracts: curves.flatMap((m) => [
      { chainId: activeChain.id, address: m.bondingCurve as Address, abi: BondingCurveAbi, functionName: "creatorFeesAccrued" as const },
      { chainId: activeChain.id, address: m.bondingCurve as Address, abi: BondingCurveAbi, functionName: "quoteAsset" as const },
    ]),
    query: { enabled: curves.length > 0 },
  });

  const claim = async (curve: Address) => {
    await tx.run([{ label: "Claim creator fees", address: curve, abi: BondingCurveAbi, functionName: "claimCreatorFees" }], async () => {
      await refetch();
    });
  };
>>>>>>> 155b2a3 (feat: integrate Privy user wallets with isolated external admin authentication)

  if (!isConnected || !address) {
    return (
      <div className="mx-auto max-w-lg rounded-md border bg-card p-8 text-center">
        <h1 className="text-xl font-semibold">Creator Dashboard</h1>
        <p className="mt-2 text-sm text-muted-foreground">Connect the wallet that launched your tokens to see markets and claimable fees.</p>
        <div className="mt-4 flex justify-center"><WalletButton /></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href="/portfolio" className="text-sm text-muted-foreground hover:text-foreground">← Portfolio</Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Creator Dashboard</h1>
        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">Creator wallet <ExplorerLink value={address} chainId={activeChain.id} /></p>
      </div>
      {isError ? (
        <div role="alert" className="rounded-md border p-8 text-center">Creator tools are temporarily unavailable. <button className="text-primary" onClick={() => void refetch()}>Retry</button></div>
      ) : isLoading || !data || data.wallet.toLowerCase() !== address.toLowerCase() ? (
        <div role="status" aria-label="Loading creator tools"><Skeleton className="h-40" /></div>
      ) : data.tokens.length === 0 ? (
        <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">No launched tokens for this wallet. <Link href="/portfolio" className="text-primary hover:underline">Back to Portfolio</Link></div>
      ) : (
        <CreatorDashboard key={address.toLowerCase()} data={data} onRefresh={async () => { await refetch(); }} />
      )}
    </div>
  );
}

function CreatorDashboard({ data, onRefresh }: { data: Creator; onRefresh: () => Promise<void> }) {
  const tx = useTransaction();
  const curves = data.tokens.flatMap((t) => t.markets.map((m) => ({ ...m, token: t.symbol })));
  const markets = new Map(data.markets.map((m) => [m.pairId, m]));
  const reads = useReadContracts({
    contracts: curves.map((m) => ({
      address: m.bondingCurve as Address,
      abi: BondingCurveAbi,
      functionName: "creatorFeesAccrued" as const,
      chainId: activeChain.id,
    })),
    query: { enabled: curves.length > 0, refetchInterval: 10_000 },
  });

  const claim = async (curve: Address) => {
    await tx.run([{ label: "Claim creator fees", address: curve, abi: BondingCurveAbi, functionName: "claimCreatorFees" }], async () => {
      await Promise.all([onRefresh(), reads.refetch()]);
    });
  };

  return (
    <>
      <section id="my-launches" className="scroll-mt-28">
        <h2 className="mb-3 text-lg font-semibold">My Launches</h2>
        <div className="space-y-3">
          {data.tokens.map((t) => {
            const primary = t.markets.find((m) => m.isPrimary);
            return (
              <div key={t.address} className="rounded-md border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <TokenAvatar symbol={t.symbol} logoUrl={t.logoUrl} size={28} />
                  <Link href={`/tokens/${t.address}`} className="font-semibold hover:underline">{t.symbol}</Link>
                  <span className="text-sm text-muted-foreground">{t.name}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Token contract <ExplorerLink value={t.address} kind="token" chainId={activeChain.id} /></div>
                <div className="mt-3 space-y-3">
                  {t.markets.map((m) => {
                    const market = markets.get(m.pairId);
                    return (
                      <div key={m.pairId} className="space-y-1 border-t pt-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/pairs/${m.pairId}`} className="font-medium hover:underline">{t.symbol}/{m.quote}</Link>
                          <Pill tone={m.isPrimary ? "blue" : "neutral"}>{m.isPrimary ? "Primary pair" : "Secondary pair"}</Pill>
                          <MarketStatusBadge market={market ?? m} />
                        </div>
                        {market?.status === "ACTIVE_CURVE" && Number.isFinite(market.graduationProgress) && (
                          <p className="text-xs text-muted-foreground">Graduation progress: {(market.graduationProgress * 100).toFixed(1)}%</p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Pair curve contract <ExplorerLink value={m.bondingCurve} chainId={activeChain.id} /></div>
                        {market?.ammPool && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Pool contract <ExplorerLink value={market.ammPool} chainId={activeChain.id} /></div>}
                        {market?.v4?.poolId && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">V4 Pool ID <ExplorerLink value={market.v4.poolId} kind="bytes32" /></div>}
                      </div>
                    );
                  })}
                  {!primary && <p className="text-sm text-muted-foreground">Primary pair status unavailable.</p>}
                </div>
                {primary?.status === "GRADUATED" ? (
                  <Link href={`/tokens/${t.address}#secondary-pairs`} className="mt-3 inline-block text-sm text-primary hover:underline">Manage secondary pairs</Link>
                ) : primary && (
                  <p className="mt-3 text-xs text-muted-foreground">Secondary-pair creation becomes available after the primary pair graduates.</p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Creator fee balance</h2>
        <p className="mb-3 mt-1 text-sm text-muted-foreground">Fees accrue per pair in its quote asset and remain claimable by your creator wallet. Different quote assets are shown separately.</p>
        <div className="grid gap-3 md:grid-cols-2">
          {curves.map((m, i) => {
            const result = reads.data?.[i];
            const accrued = result?.status === "success" ? result.result : undefined;
            const unavailable = reads.isError || result?.status === "failure";
            return (
              <div key={m.pairId} className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-4">
                <div>
                  <Link href={`/pairs/${m.pairId}`} className="text-sm font-medium hover:underline">{m.token}/{m.quote}</Link>
                  <p className="tabular mt-1 text-sm" aria-live="polite">
                    {unavailable ? "Balance unavailable" : accrued !== undefined ? `${formatTokenAmount(accrued, m.quoteDecimals, 6)} ${m.quote}` : "Loading balance…"}
                  </p>
                  {unavailable && <button className="text-xs text-primary hover:underline" onClick={() => void reads.refetch()}>Retry balance</button>}
                </div>
                <Button size="sm" disabled={unavailable || !accrued || tx.busy} onClick={() => void claim(m.bondingCurve as Address)}>
                  Claim creator fees
                </Button>
              </div>
            );
          })}
          {!curves.length && <p className="text-sm text-muted-foreground">Fee balances will appear when your pairs are indexed.</p>}
        </div>
        <TransactionStatus state={tx.state} onDismiss={tx.reset} />
      </section>
    </>
  );
}
