import { AVAILABILITY, PROVIDER_STATUS, X_ENV_VAR } from "../constants";
import { providerResult, type ProviderResult } from "./types";

export type XPostIntel = {
  id: string;
  text: string;
  createdAt: string;
  url: string;
  likeCount?: number | null;
  replyCount?: number | null;
  repostCount?: number | null;
};

export type XAccountIntel = {
  handle: string | null;
  url: string | null;
  provenance: string | null;
  recentPosts: XPostIntel[];
};

/**
 * Official X posts require authenticated API access. DEXOMO does not scrape X.
 */
export function lookupXAccount(input: {
  officialUrl?: string | null;
  provenance?: string | null;
}): ProviderResult<XAccountIntel> {
  const token = process.env[X_ENV_VAR]?.trim();
  const officialUrl = input.officialUrl ?? null;
  if (!token) {
    return providerResult("x", PROVIDER_STATUS.AUTH_REQUIRED, AVAILABILITY.AUTH_REQUIRED, {
      reason: `${X_ENV_VAR} is required for official X post lookup. DEXOMO does not scrape X.`,
      url: officialUrl,
      provenance: input.provenance ?? null,
      data: {
        handle: handleFromUrl(officialUrl),
        url: officialUrl,
        provenance: input.provenance ?? null,
        recentPosts: [],
      },
    });
  }
  return providerResult("x", PROVIDER_STATUS.INTERFACE_ONLY, AVAILABILITY.UNAVAILABLE, {
    reason: "An X bearer token is present, but this foundation does not request post payloads.",
    url: officialUrl,
    provenance: input.provenance ?? null,
    data: {
      handle: handleFromUrl(officialUrl),
      url: officialUrl,
      provenance: input.provenance ?? null,
      recentPosts: [],
    },
  });
}

function handleFromUrl(url: string | null): string | null {
  if (!url) return null;
  const m = url.match(/(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)/i);
  return m?.[1] ?? null;
}
