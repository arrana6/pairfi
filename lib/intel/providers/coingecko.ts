import { COINGECKO_API } from "@/lib/data/config";
import { cached, cacheKey } from "@/lib/data/cache";
import { AVAILABILITY, COINGECKO_PLATFORM_BY_CHAIN, INTEL_CACHE_TTL, PROVIDER_STATUS } from "../constants";
import { providerResult, readJson, type ProviderLookupInput, type ProviderResult } from "./types";

export type CoinGeckoTokenIntel = {
  id: string;
  name: string | null;
  symbol: string | null;
  contractAddress: string;
  homepage: string | null;
  twitter: string | null;
  github: string | null;
  url: string;
};

export function rejectSymbolOnlyCoinGeckoMatch(symbol: string): ProviderResult<CoinGeckoTokenIntel> {
  return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.AMBIGUOUS, AVAILABILITY.AMBIGUOUS, {
    reason: `Symbol-only matching is disabled (${symbol}). CoinGecko lookup requires chain/platform + contract address.`,
  });
}

export async function lookupCoinGecko(input: ProviderLookupInput): Promise<ProviderResult<CoinGeckoTokenIntel>> {
  const platform = COINGECKO_PLATFORM_BY_CHAIN[input.chainId];
  const address = input.tokenAddress.toLowerCase();
  if (!platform) {
    return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
      reason: `No CoinGecko asset platform is configured for chain ${input.chainId}.`,
    });
  }
  if (!/^0x[0-9a-f]{40}$/.test(address)) {
    return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
      reason: "CoinGecko lookup requires a 20-byte contract address.",
    });
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const url = `${COINGECKO_API}/coins/${platform}/contract/${address}`;
  const run = async (): Promise<ProviderResult<CoinGeckoTokenIntel>> => {
    try {
      const res = await fetchImpl(url, { headers: { accept: "application/json" } });
      if (res.status === 404) {
        return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND, {
          reason: "CoinGecko has no coin matched to this chain + contract address.",
          url: `https://www.coingecko.com`,
        });
      }
      if (!res.ok) {
        return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
          reason: `CoinGecko returned HTTP ${res.status}.`,
        });
      }
      const body = (await readJson(res)) as Record<string, unknown> | null;
      const id = typeof body?.id === "string" ? body.id : null;
      if (!id) {
        return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND, {
          reason: "CoinGecko response did not include a coin id for this contract.",
        });
      }
      const links = (body?.links ?? {}) as Record<string, unknown>;
      const homepage = Array.isArray(links.homepage) ? String(links.homepage[0] ?? "") || null : typeof links.homepage === "string" ? links.homepage : null;
      const twitter = typeof links.twitter_screen_name === "string" && links.twitter_screen_name ? `https://x.com/${links.twitter_screen_name}` : null;
      const repos = (links.repos_url ?? {}) as Record<string, unknown>;
      const github = Array.isArray(repos.github) ? String(repos.github[0] ?? "") || null : null;
      const page = `https://www.coingecko.com/en/coins/${id}`;
      return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.FOUND, AVAILABILITY.FOUND, {
        url: page,
        title: typeof body?.name === "string" ? body.name : id,
        data: {
          id,
          name: typeof body?.name === "string" ? body.name : null,
          symbol: typeof body?.symbol === "string" ? body.symbol : null,
          contractAddress: address,
          homepage,
          twitter,
          github,
          url: page,
        },
      });
    } catch (err) {
      return providerResult<CoinGeckoTokenIntel>("coingecko", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
        reason: err instanceof Error ? err.message : "CoinGecko request failed.",
      });
    }
  };
  if (input.fetchImpl) return run();
  return cached<ProviderResult<CoinGeckoTokenIntel>>(
    cacheKey(["intel", "coingecko", platform, address]),
    INTEL_CACHE_TTL.externalMs,
    run,
  );
}
