import { agentsPreviewHost } from "@/lib/agents/live/service";
import { loadNativeCatalog, type NativeMarketFact } from "@/lib/agents/live/native-catalog";

const UNAVAILABLE = "unavailable" as const;

/** Read-only DYOR from PairFi native market observations. Missing metrics stay unavailable. */
export async function buildAgentsDyorReport(input: { chainId: number; token: string }) {
  const previewHost = agentsPreviewHost.getStore() ?? "";
  const catalog = await loadNativeCatalog(previewHost);
  const token = input.token.toLowerCase();
  const pairs = catalog.available ? catalog.pairs.filter((pair) => pair.baseToken.toLowerCase() === token || pair.quoteAsset.toLowerCase() === token) : [];
  const identity = pairs.find((pair) => pair.baseToken.toLowerCase() === token) ?? null;
  const trades = summed(pairs, "tradeCount");
  const buys = summed(pairs, "buyCount");
  const sells = summed(pairs, "sellCount");
  const volume = summedText(pairs, "volume24hUsd");
  return {
    invented: false,
    chainId: input.chainId,
    tokenAddress: token,
    generatedAt: new Date().toISOString(),
    source: catalog.available ? "pairfi-native" : "unavailable",
    tokenIdentity: {
      name: null,
      symbol: identity?.baseSymbol || null,
      availability: identity ? "available" : UNAVAILABLE,
      unavailableReason: identity ? undefined : catalog.reason ?? "Token was not observed in PairFi native markets.",
      claims: identity ? [{ text: `PairFi native markets list ${identity.baseSymbol || "this token"}.` }] : [],
    },
    marketSummary: {
      availability: pairs.length ? "available" : UNAVAILABLE,
      unavailableReason: pairs.length ? undefined : catalog.reason ?? "No PairFi native market was observed for this token.",
      claims: pairs.length ? [{ text: `${pairs.length} PairFi native market${pairs.length === 1 ? "" : "s"} observed.` }] : [],
      marketCount: pairs.length,
    },
    marketActivity: {
      availability: trades == null && buys == null && sells == null && volume == null ? UNAVAILABLE : "available",
      unavailableReason: trades == null && buys == null && sells == null ? "Native markets did not include trade counts for this token." : undefined,
      tradeCount: trades,
      swapCount: null,
      buyCount: buys,
      sellCount: sells,
      volume24hUsd: volume,
    },
    liquidityActivity: {
      availability: UNAVAILABLE,
      unavailableReason: "Liquidity depth is not available from the native market summary.",
      claims: [],
    },
    developerActivity: {
      availability: UNAVAILABLE,
      unavailableReason: "Developer activity is not available from PairFi native observations.",
      claims: [],
    },
    dataAvailability: {
      holderConcentration: UNAVAILABLE,
      externalSentiment: UNAVAILABLE,
      suspiciousActivity: UNAVAILABLE,
      walletMetrics: UNAVAILABLE,
      markets: pairs.length ? "available" : UNAVAILABLE,
    },
  };
}

function summed(pairs: NativeMarketFact[], key: "tradeCount" | "buyCount" | "sellCount"): number | null {
  const values = pairs.map((pair) => pair[key]);
  if (!values.some((value) => typeof value === "number")) return null;
  return values.reduce<number>((sum, value) => sum + (typeof value === "number" ? value : 0), 0);
}

function summedText(pairs: NativeMarketFact[], key: "volume24hUsd"): string | null {
  const values = pairs.flatMap((pair) => {
    const parsed = Number(pair[key]);
    return Number.isFinite(parsed) ? [parsed] : [];
  });
  if (!values.length) return null;
  return String(values.reduce((sum, value) => sum + value, 0));
}
