import type { AvailabilityState, ProviderStatus } from "../constants";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type ProviderResult<T> = {
  provider: string;
  status: ProviderStatus;
  availability: AvailabilityState;
  data: T | null;
  reason?: string;
  url?: string | null;
  title?: string | null;
  provenance?: string | null;
};

export type ProviderLookupInput = {
  chainId: number;
  tokenAddress: string;
  fetchImpl?: FetchLike;
};

export function providerResult<T>(
  provider: string,
  status: ProviderStatus,
  availability: AvailabilityState,
  extra: {
    data?: T | null;
    reason?: string;
    url?: string | null;
    title?: string | null;
    provenance?: string | null;
  } = {},
): ProviderResult<T> {
  return {
    provider,
    status,
    availability,
    data: extra.data ?? null,
    reason: extra.reason,
    url: extra.url ?? null,
    title: extra.title ?? null,
    provenance: extra.provenance ?? null,
  };
}

export async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
