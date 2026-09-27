import { withNativeApi } from "@/lib/native-api";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { json } from "@/lib/api/serialize";
import { toNumber } from "@/lib/analytics/math";

export const dynamic = "force-dynamic";

const DEVIATION_WARN_PCT = 10;

/** Oracle monitoring: last update, price, deviation vs. 1h ago and status for every quote asset. */
const localGET = adminRoute(undefined, async () => {
  const assets = await prisma.asset.findMany({ orderBy: { symbol: "asc" } });
  const hourAgo = new Date(Date.now() - 3_600_000);
  const rows = [];
  for (const a of assets) {
    const [prev, history] = await Promise.all([
      prisma.oracleSnapshot.findFirst({ where: { asset: a.address, timestamp: { lte: hourAgo } }, orderBy: { timestamp: "desc" } }),
      prisma.oracleSnapshot.findMany({ where: { asset: a.address }, orderBy: { timestamp: "desc" }, take: 96 }),
    ]);
    const price = toNumber(a.priceUsd);
    const prevPrice = prev ? toNumber(prev.priceUsd) : null;
    const deviation = prevPrice && prevPrice > 0 ? ((price - prevPrice) / prevPrice) * 100 : null;
    let status: string = a.oracleStatus;
    if (status === "HEALTHY" && deviation !== null && Math.abs(deviation) > DEVIATION_WARN_PCT) status = "DEVIATING";
    const marketCount = await prisma.pair.count({ where: { quoteAsset: a.address } });
    rows.push({
      address: a.address,
      symbol: a.symbol,
      type: a.type,
      oracle: a.oracle,
      priceUsd: a.priceUsd,
      lastUpdate: a.oracleUpdatedAt,
      deviation1h: deviation,
      status,
      registryStatus: a.status,
      marketCount,
      history: history.reverse().map((h) => ({ t: h.timestamp, p: toNumber(h.priceUsd), s: h.status })),
      policy: "Stale or halted feed blocks NEW launches with this asset on-chain (PairFiFactory.previewCurve reverts). Existing markets keep trading; valuation shows the last good price.",
    });
  }
  return json({ oracles: rows, deviationThresholdPct: DEVIATION_WARN_PCT });
});

export const GET = withNativeApi(localGET);
