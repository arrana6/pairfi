import { cmcApiKey } from "@/lib/data/config";
import { AVAILABILITY, CMC_ENV_VAR, PROVIDER_STATUS } from "../constants";
import { providerResult, type ProviderLookupInput, type ProviderResult } from "./types";

export type CoinMarketCapTokenIntel = {
  id: string | number;
  slug: string | null;
  url: string | null;
};

/**
 * CoinMarketCap token-by-contract lookup requires CMC_API_KEY.
 * Core DYOR does not call the paid API and does not block on CMC.
 */
export function lookupCoinMarketCap(input: ProviderLookupInput): ProviderResult<CoinMarketCapTokenIntel> {
  const key = cmcApiKey();
  if (!key) {
    return providerResult("coinmarketcap", PROVIDER_STATUS.AUTH_REQUIRED, AVAILABILITY.AUTH_REQUIRED, {
      reason: `${CMC_ENV_VAR} is required for CoinMarketCap token lookup. DYOR continues without CMC.`,
      provenance: CMC_ENV_VAR,
    });
  }
  return providerResult("coinmarketcap", PROVIDER_STATUS.INTERFACE_ONLY, AVAILABILITY.UNAVAILABLE, {
    reason: "A CMC key is present, but this foundation does not call paid CoinMarketCap endpoints.",
    url: `https://coinmarketcap.com`,
    provenance: `chain ${input.chainId} + ${input.tokenAddress.toLowerCase()}`,
  });
}
