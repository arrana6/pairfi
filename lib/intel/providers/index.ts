import { AVAILABILITY, PROVIDER_STATUS } from "../constants";
import type { PairFiMetadataIntel } from "../types";
import { lookupBlockscout, type BlockscoutTokenIntel } from "./blockscout";
import { lookupCoinGecko, type CoinGeckoTokenIntel } from "./coingecko";
import { lookupCoinMarketCap, type CoinMarketCapTokenIntel } from "./coinmarketcap";
import { githubFromSources, projectWebsiteFromSources } from "./links";
import type { FetchLike, ProviderResult } from "./types";
import { lookupXAccount, type XAccountIntel } from "./x";

export type ExternalLookupSet = {
  blockscout: ProviderResult<BlockscoutTokenIntel>;
  coingecko: ProviderResult<CoinGeckoTokenIntel>;
  coinmarketcap: ProviderResult<CoinMarketCapTokenIntel>;
  x: ProviderResult<XAccountIntel>;
  website: ProviderResult<{ url: string; provenance: string }>;
  github: ProviderResult<{ url: string; provenance: string }>;
};

export async function lookupExternalSources(input: {
  chainId: number;
  tokenAddress: string;
  metadata?: PairFiMetadataIntel | null;
  fetchImpl?: FetchLike;
  enableNetwork?: boolean;
}): Promise<ExternalLookupSet> {
  const fetchImpl = input.fetchImpl;
  const enable = input.enableNetwork !== false;

  const [blockscout, coingecko, coinmarketcap] = await Promise.all([
    enable
      ? settle<BlockscoutTokenIntel>(() => lookupBlockscout({ chainId: input.chainId, tokenAddress: input.tokenAddress, fetchImpl }), "blockscout")
      : skipped<BlockscoutTokenIntel>("blockscout"),
    enable
      ? settle<CoinGeckoTokenIntel>(() => lookupCoinGecko({ chainId: input.chainId, tokenAddress: input.tokenAddress, fetchImpl }), "coingecko")
      : skipped<CoinGeckoTokenIntel>("coingecko"),
    settle(() => lookupCoinMarketCap({ chainId: input.chainId, tokenAddress: input.tokenAddress }), "coinmarketcap"),
  ]);

  const websiteCandidates = [
    { url: input.metadata?.website, provenance: "PAIRFI_METADATA" },
    { url: coingecko.data?.homepage, provenance: "COINGECKO" },
  ];
  const githubCandidates = [
    { url: input.metadata?.github, provenance: "PAIRFI_METADATA" },
    { url: coingecko.data?.github, provenance: "COINGECKO" },
  ];
  const xUrl = input.metadata?.x ?? coingecko.data?.twitter ?? null;
  const xProvenance = input.metadata?.x ? "PAIRFI_METADATA" : coingecko.data?.twitter ? "COINGECKO" : null;

  return {
    blockscout,
    coingecko,
    coinmarketcap,
    x: lookupXAccount({ officialUrl: xUrl, provenance: xProvenance }),
    website: projectWebsiteFromSources(websiteCandidates),
    github: githubFromSources(githubCandidates),
  };
}

async function settle<T>(fn: () => Promise<ProviderResult<T>> | ProviderResult<T>, provider: string): Promise<ProviderResult<T>> {
  try {
    return await fn();
  } catch (err) {
    return {
      provider,
      status: PROVIDER_STATUS.UNAVAILABLE,
      availability: AVAILABILITY.UNAVAILABLE,
      data: null,
      reason: err instanceof Error ? err.message : "Provider failed.",
    };
  }
}

function skipped<T>(provider: string): ProviderResult<T> {
  return {
    provider,
    status: PROVIDER_STATUS.UNAVAILABLE,
    availability: AVAILABILITY.UNAVAILABLE,
    data: null,
    reason: "Network lookups were disabled for this request.",
  };
}

export { lookupBlockscout } from "./blockscout";
export { lookupCoinGecko, rejectSymbolOnlyCoinGeckoMatch } from "./coingecko";
export { lookupCoinMarketCap } from "./coinmarketcap";
export { lookupXAccount } from "./x";
export { githubFromSources, projectWebsiteFromSources, enrichGithubRepo } from "./links";
