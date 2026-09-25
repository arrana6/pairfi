import { withNativeApi } from "@/lib/native-api";
import { serviceAssets, serviceListMarkets } from "@/lib/data/service";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Category = quote-asset type. Live and demo both derive from markets, never fabricated. */
async function localGET() {
  const [{ assets }, { markets, meta }] = await Promise.all([serviceAssets(), serviceListMarkets({ limit: 500 })]);
  const types = ["CRYPTO", "STABLECOIN", "STOCK_TOKEN", "ETF", "COMMODITY", "RWA", "FAN_TOKEN", "OTHER"] as const;
  const categories = types.map((type) => {
    const members = markets.filter((m) => m.quote.type === type);
    const quotes = assets.filter((a) => a.type === type);
    return {
      type,
      marketCount: members.length,
      assetCount: quotes.length,
      volume24hUsd: members.reduce((s, m) => s + Number(m.volume24hUsd ?? 0), 0),
      liquidityUsd: members.reduce((s, m) => s + Number(m.liquidityUsd ?? 0), 0),
      topMarkets: members.slice(0, 5),
    };
  }).filter((c) => c.marketCount > 0 || c.assetCount > 0);
  return json({ categories, meta });
}

export const GET = withNativeApi(localGET);
