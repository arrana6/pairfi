import { ROBINHOOD_CHAIN_ID, ROBINHOOD_MAINNET_EXPLORER, ROBINHOOD_TESTNET_CHAIN_ID, ROBINHOOD_TESTNET_EXPLORER } from "@/lib/chain/config";
import { AVAILABILITY, PROVIDER_STATUS } from "../constants";
import { cached, cacheKey } from "@/lib/data/cache";
import { INTEL_CACHE_TTL } from "../constants";
import { providerResult, readJson, type ProviderLookupInput, type ProviderResult } from "./types";

export type BlockscoutTokenIntel = {
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  totalSupply: string | null;
  verified: boolean | null;
  creator: string | null;
  explorerUrl: string;
};

export function blockscoutExplorerOrigin(chainId: number): string | null {
  if (chainId === ROBINHOOD_CHAIN_ID) return ROBINHOOD_MAINNET_EXPLORER;
  if (chainId === ROBINHOOD_TESTNET_CHAIN_ID) return ROBINHOOD_TESTNET_EXPLORER;
  return null;
}

export async function lookupBlockscout(input: ProviderLookupInput): Promise<ProviderResult<BlockscoutTokenIntel>> {
  const origin = blockscoutExplorerOrigin(input.chainId);
  const address = input.tokenAddress.toLowerCase();
  const explorerUrl = origin ? `${origin}/token/${address}` : null;
  if (!origin) {
    return providerResult<BlockscoutTokenIntel>("blockscout", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
      reason: `No public Blockscout explorer is configured for chain ${input.chainId}.`,
    });
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const key = cacheKey(["intel", "blockscout", input.chainId, address]);
  const run = async (): Promise<ProviderResult<BlockscoutTokenIntel>> => {
    try {
      const [tokenRes, contractRes, addressRes] = await Promise.all([
        fetchImpl(`${origin}/api/v2/tokens/${address}`, { headers: { accept: "application/json" } }),
        fetchImpl(`${origin}/api/v2/smart-contracts/${address}`, { headers: { accept: "application/json" } }),
        fetchImpl(`${origin}/api/v2/addresses/${address}`, { headers: { accept: "application/json" } }),
      ]);
      if (tokenRes.status === 404 && contractRes.status === 404) {
        return providerResult<BlockscoutTokenIntel>("blockscout", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND, {
          reason: "Blockscout did not return a token or contract for this address.",
          url: explorerUrl,
        });
      }
      if (!tokenRes.ok && tokenRes.status >= 500) {
        return providerResult<BlockscoutTokenIntel>("blockscout", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
          reason: `Blockscout token lookup failed with HTTP ${tokenRes.status}.`,
          url: explorerUrl,
        });
      }
      const tokenBody = tokenRes.ok ? ((await readJson(tokenRes)) as Record<string, unknown> | null) : null;
      const contractBody = contractRes.ok ? ((await readJson(contractRes)) as Record<string, unknown> | null) : null;
      const addressBody = addressRes.ok ? ((await readJson(addressRes)) as Record<string, unknown> | null) : null;
      const creator = creatorHash(addressBody);
      const verified =
        typeof contractBody?.is_verified === "boolean"
          ? contractBody.is_verified
          : typeof contractBody?.verified === "boolean"
            ? contractBody.verified
            : null;
      return providerResult<BlockscoutTokenIntel>("blockscout", PROVIDER_STATUS.FOUND, AVAILABILITY.FOUND, {
        url: explorerUrl,
        title: "Robinhood Blockscout",
        data: {
          name: typeof tokenBody?.name === "string" ? tokenBody.name : null,
          symbol: typeof tokenBody?.symbol === "string" ? tokenBody.symbol : null,
          decimals: typeof tokenBody?.decimals === "string" ? Number(tokenBody.decimals) : typeof tokenBody?.decimals === "number" ? tokenBody.decimals : null,
          totalSupply: typeof tokenBody?.total_supply === "string" ? tokenBody.total_supply : null,
          verified,
          creator,
          explorerUrl: explorerUrl ?? `${origin}/token/${address}`,
        },
      });
    } catch (err) {
      return providerResult<BlockscoutTokenIntel>("blockscout", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
        reason: err instanceof Error ? err.message : "Blockscout request failed.",
        url: explorerUrl,
      });
    }
  };
  if (input.fetchImpl) return run();
  return cached<ProviderResult<BlockscoutTokenIntel>>(key, INTEL_CACHE_TTL.externalMs, run);
}

export function blockscoutUnavailable(reason: string): ProviderResult<BlockscoutTokenIntel> {
  return providerResult<BlockscoutTokenIntel>("blockscout", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, { reason });
}

function creatorHash(body: Record<string, unknown> | null): string | null {
  if (!body) return null;
  const value = body.creator_address_hash;
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && typeof (value as { hash?: string }).hash === "string") {
    return (value as { hash: string }).hash;
  }
  return null;
}
