"use client";

import { use } from "react";
import { MarketRecoveryNav } from "@/components/terminal/market-recovery-nav";
import { MarketWorkspace } from "@/components/terminal/market-workspace";
import { LoadingRows, TerminalSurface, UnavailableState } from "@/components/terminal-ui";
import { ApiError, useDiscoveryMarket } from "@/hooks/use-api";

function RequestedMarket({ chainId, venueId, poolId }: { chainId: string; venueId: string; poolId: string }) {
  const shownPool = poolId.trim().slice(0, 80);
  return (
    <p className="pf-t-xs m-0 mb-3 break-all text-pf-fg-3">
      Requested market {chainId.trim() || "—"} · {venueId.trim() || "—"} · {shownPool || "—"}
    </p>
  );
}

/**
 * Discovery market detail (Next 16: `params` is a Promise).
 * Composes the Layer 1 market workspace; chart intervals are 5m/1h only.
 */
export default function DiscoveryMarketPage({
  params,
}: {
  params: Promise<{ chainId: string; venueId: string; poolId: string }>;
}) {
  const { chainId, venueId, poolId } = use(params);
  const { data, error, isLoading, isError, isFetching, refetch } = useDiscoveryMarket(chainId, venueId, poolId);
  const status = error instanceof ApiError ? error.status : undefined;

  if (isLoading) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Discovery market</h1>
        <MarketRecoveryNav />
        <RequestedMarket chainId={chainId} venueId={venueId} poolId={poolId} />
        <LoadingRows rows={8} label="Loading market" caption="Fetching the indexed Discovery market. No figures are filled in while this waits." />
      </TerminalSurface>
    );
  }

  if (isError && !data && (status === 404 || status === 400)) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">{status === 400 ? "Market address is not valid" : "Market not found"}</h1>
        <MarketRecoveryNav />
        <RequestedMarket chainId={chainId} venueId={venueId} poolId={poolId} />
        <UnavailableState
          title={status === 400 ? "Market address is not valid" : "Market not found"}
          description="This Discovery market is not in the index. No numbers are shown instead of guessed ones."
        />
      </TerminalSurface>
    );
  }

  if ((isError && !data) || !data) {
    return (
      <TerminalSurface className="min-w-0">
        <h1 className="sr-only">Market could not load</h1>
        <MarketRecoveryNav />
        <RequestedMarket chainId={chainId} venueId={venueId} poolId={poolId} />
        <UnavailableState
          title="Market could not load"
          description="DEXOMO could not load this Discovery market. No numbers are shown instead of guessed ones."
          retry={
            <button
              type="button"
              onClick={() => void refetch()}
              className="pf-t-sm text-pf-accent underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pf-accent"
            >
              Retry
            </button>
          }
        />
      </TerminalSurface>
    );
  }

  return (
    <MarketWorkspace
      chainId={chainId}
      venueId={venueId}
      poolId={poolId}
      data={data}
      refreshFailed={isError}
      refreshing={isFetching}
      onRetry={() => void refetch()}
    />
  );
}
