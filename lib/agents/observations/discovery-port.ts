import { oracleConfigured, oracleRead } from "@/lib/discovery/remote";
import type { DiscoveryMarketView } from "@/lib/discovery/view";
import { hostedPublicWebRuntime } from "@/lib/server/hosted-environment";

/** Explicit discovery read for agent observation. Implementations must not open Discovery Prisma. */
export type DiscoveryMarketRead = {
  list(input: { chainId: number; token?: string; limit?: number }): Promise<DiscoveryMarketView[]>;
  get(input: { chainId: number; venue: string; poolId: string }): Promise<DiscoveryMarketView | null>;
};

function query(values: Record<string, string | number | undefined>): string {
  return new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string | number] => entry[1] != null).map(([key, value]) => [key, String(value)])).toString();
}

function isAsset(value: unknown): boolean {
  return !!value && typeof value === "object" && typeof (value as { address?: unknown }).address === "string";
}

function isMarket(value: unknown): value is DiscoveryMarketView {
  if (!value || typeof value !== "object") return false;
  const row = value as { poolId?: unknown; venueId?: unknown; chainId?: unknown; base?: unknown; quote?: unknown };
  return typeof row.poolId === "string" && typeof row.venueId === "string" && typeof row.chainId === "number" && isAsset(row.base) && isAsset(row.quote);
}

function marketIdentity(market: DiscoveryMarketView): string {
  return market.marketKey || `${market.chainId}:${market.venueId}:${market.poolId.toLowerCase()}`;
}

function marketsFrom(payload: unknown): DiscoveryMarketView[] {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { markets?: unknown }).markets)) {
    throw new Error("Discovery market list is not usable.");
  }
  return (payload as { markets: unknown[] }).markets.filter(isMarket);
}

/**
 * Hosted and oracle-backed hosts keep the Discovery HTTP read.
 * Local development may reuse the existing Discovery list/detail queries when
 * DISCOVERY_DATABASE_URL is present. This still does not import Discovery Prisma.
 */
export function agentDiscoveryMarketRead(
  signal?: AbortSignal,
  env: Record<string, string | undefined> = process.env,
): DiscoveryMarketRead {
  if (agentDiscoveryUsesLocalDatabase(env)) return localDiscoveryMarketRead();
  return httpDiscoveryMarketRead(signal);
}

/** Hosted and oracle-backed hosts stay on Discovery HTTP. Local DB reads stay off those runtimes. */
export function agentDiscoveryUsesLocalDatabase(env: Record<string, string | undefined> = process.env): boolean {
  return !hostedPublicWebRuntime(env) && !oracleConfigured() && Boolean(env.DISCOVERY_DATABASE_URL?.trim());
}

export function agentDiscoveryHistoryMode(
  env: Record<string, string | undefined> = process.env,
): "http" | "database" {
  return agentDiscoveryUsesLocalDatabase(env) ? "database" : "http";
}

function localDiscoveryMarketRead(): DiscoveryMarketRead {
  return {
    async list(input) {
      const { listDiscoveryMarkets } = await import("@/lib/discovery/queries");
      const take = input.limit ?? 50;
      if (!input.token) return marketsFrom(await listDiscoveryMarkets({ chainId: input.chainId, limit: take }));
      const [base, quote] = await Promise.all([
        listDiscoveryMarkets({ chainId: input.chainId, base: input.token, limit: take }),
        listDiscoveryMarkets({ chainId: input.chainId, quote: input.token, limit: take }),
      ]);
      const seen = new Set<string>();
      return [...marketsFrom(base), ...marketsFrom(quote)].filter((market) => {
        const key = marketIdentity(market);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    async get(input) {
      const { getDiscoveryMarket } = await import("@/lib/discovery/queries");
      const detail = await getDiscoveryMarket(input.chainId, input.venue, input.poolId);
      return isMarket(detail?.market) ? detail.market : null;
    },
  };
}

/**
 * Discovery HTTP client for agent observation.
 * This is the oracle read used by the discovery API. It does not import Discovery Prisma.
 */
export function httpDiscoveryMarketRead(signal?: AbortSignal): DiscoveryMarketRead {
  return {
    async list(input) {
      const take = input.limit ?? 50;
      if (!input.token) return marketsFrom(await oracleRead(`markets?${query({ chainId: input.chainId, limit: take })}`, undefined, signal));
      const [base, quote] = await Promise.all([
        oracleRead(`markets?${query({ chainId: input.chainId, base: input.token, limit: take })}`, undefined, signal),
        oracleRead(`markets?${query({ chainId: input.chainId, quote: input.token, limit: take })}`, undefined, signal),
      ]);
      const seen = new Set<string>();
      return [...marketsFrom(base), ...marketsFrom(quote)].filter((market) => {
        const key = marketIdentity(market);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    async get(input) {
      const detail = await oracleRead<{ market?: unknown }>(`markets/${input.chainId}/${encodeURIComponent(input.venue)}/${encodeURIComponent(input.poolId)}`, undefined, signal);
      return isMarket(detail?.market) ? detail.market : null;
    },
  };
}
