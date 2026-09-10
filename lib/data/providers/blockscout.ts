import { cached, cacheKey } from "@/lib/data/cache";
import { BLOCKSCOUT_PRO_REST, liveChainId, blockscoutApiKey } from "@/lib/data/config";
import { fetchJsonOrNull } from "@/lib/data/http";

function headers(): Record<string, string> {
  const key = blockscoutApiKey();
  return key ? { authorization: `Bearer ${key}` } : {};
}

function rest(path: string): string {
  const chain = liveChainId();
  const key = blockscoutApiKey();
  const qs = key ? `${path.includes("?") ? "&" : "?"}apikey=${encodeURIComponent(key)}` : "";
  return `${BLOCKSCOUT_PRO_REST}/${chain}/api/v2${path}${qs}`;
}

export function blockscoutConfigured(): boolean {
  return Boolean(blockscoutApiKey());
}

export type BsHolder = { address: string; value: string };

export async function blockscoutTokenHolders(token: string, limit = 50): Promise<{ holders: BsHolder[]; totalSupply: string | null } | null> {
  if (!blockscoutApiKey()) return null;
  const addr = token.toLowerCase();
  return cached(cacheKey(["bs", "holders", addr, limit]), 60_000, async () => {
    const body = await fetchJsonOrNull<{ items?: { address?: { hash?: string }; value?: string }[]; next_page_params?: unknown }>(
      rest(`/tokens/${addr}/holders`),
      { provider: "blockscout", headers: headers() },
    );
    if (!body?.items) return null;
    const tokenBody = await fetchJsonOrNull<{ total_supply?: string }>(rest(`/tokens/${addr}`), {
      provider: "blockscout",
      headers: headers(),
    });
    return {
      totalSupply: tokenBody?.total_supply ?? null,
      holders: body.items.slice(0, limit).map((h) => ({
        address: (h.address?.hash ?? "").toLowerCase(),
        value: h.value ?? "0",
      })),
    };
  });
}

export async function blockscoutTokenMeta(token: string): Promise<{ name?: string; symbol?: string; decimals?: string; holders?: string } | null> {
  if (!blockscoutApiKey()) return null;
  const addr = token.toLowerCase();
  return cached(cacheKey(["bs", "token", addr]), 120_000, async () => {
    return fetchJsonOrNull(rest(`/tokens/${addr}`), { provider: "blockscout", headers: headers() });
  });
}
