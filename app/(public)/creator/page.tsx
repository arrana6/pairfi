"use client";

import { activeChain } from "@/lib/chain/config";

import Link from "next/link";
import { useAccount, useReadContracts } from "wagmi";
import type { Address } from "viem";
import { BondingCurveAbi } from "@/lib/abis";
import { useCreator } from "@/hooks/use-api";
import { useTransaction } from "@/hooks/use-transaction";
import { TokenAvatar } from "@/components/token-avatar";
import { TransactionStatus } from "@/components/transaction-status";
import { WalletButton } from "@/components/wallet-button";
import { ExplorerLink } from "@/components/explorer-link";
import { Pill, MarketStatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { formatTokenAmount } from "@/lib/format";

export default function CreatorPage() {
  const { address, isConnected } = useAccount();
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

  if (!isConnected || !address) {
    return (
      <div className="mx-auto max-w-lg rounded-md border bg-card p-8 text-center">
        <h1 className="text-xl font-semibold">Creator dashboard</h1>
        <p className="mt-2 text-sm text-muted-foreground">Connect the wallet that launched your tokens to see markets and claimable fees.</p>
        <div className="mt-4 flex justify-center">
          <WalletButton />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="kicker">Creator</p>
        <h1 className="text-2xl font-semibold tracking-tight">My tokens & earnings</h1>
        <p className="text-sm text-muted-foreground">
          Fees accrue per market in the quote asset and stay claimable until you claim. PairFi does not transfer creator fees on every trade.
        </p>
      </div>

      <section>
        <h2 className="mb-3 text-lg font-semibold">My tokens</h2>
        {!data?.tokens.length ? (
          <p className="text-sm text-muted-foreground">No launched tokens for this wallet.</p>
        ) : (
          <div className="space-y-3">
            {data.tokens.map((t) => (
              <div key={t.address} className="rounded-md border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <TokenAvatar symbol={t.symbol} logoUrl={t.logoUrl} size={28} />
                  <Link href={`/tokens/${t.address}`} className="font-semibold hover:underline">
                    {t.symbol}
                  </Link>
                  <span className="text-sm text-muted-foreground">{t.name}</span>
                  <ExplorerLink value={t.address} kind="token" />
                </div>
                <div className="mt-3 space-y-2">
                  {t.markets.map((m) => (
                    <div key={m.pairId} className="flex flex-wrap items-center gap-2 text-sm">
                      <Link href={`/pairs/${m.pairId}`} className="hover:underline">
                        {t.symbol}/{m.quote}
                      </Link>
                      {m.isPrimary ? <Pill tone="blue">Primary</Pill> : <Pill tone="neutral">Secondary</Pill>}
                      <MarketStatusBadge market={{ status: m.status } as never} />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Creator earnings</h2>
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:text-left">
                <th>Market</th>
                <th>Quote</th>
                <th>Claimable</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {curves.map((m, i) => {
                const accrued = reads.data?.[i * 2]?.result as bigint | undefined;
                return (
                  <tr key={m.pairId} className="border-t">
                    <td className="px-3 py-2">
                      <Link href={`/pairs/${m.pairId}`} className="hover:underline">
                        {m.token}/{m.quote}
                      </Link>
                    </td>
                    <td className="px-3">{m.quote}</td>
                    <td className="tabular px-3">{accrued !== undefined ? formatTokenAmount(accrued, m.quoteDecimals ?? 18, 6) : "…"} {m.quote}</td>
                    <td className="px-3 text-right">
                      <Button size="xs" disabled={!accrued} onClick={() => claim(m.bondingCurve as Address)}>
                        Claim
                      </Button>
                    </td>
                  </tr>
                );
              })}
              {!curves.length && (
                <tr>
                  <td colSpan={4} className="px-3 py-8 text-center text-muted-foreground">
                    No markets yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <TransactionStatus state={tx.state} onDismiss={tx.reset} />
      </section>
    </div>
  );
}
