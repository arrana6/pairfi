import { prisma } from "@/lib/db";
import { listMarkets } from "@/lib/api/markets";
import { error, isAddress, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isAddress(address)) return error("Invalid address");
  const asset = await prisma.asset.findUnique({ where: { address: address.toLowerCase() } });
  if (!asset) return error("Asset not found", 404);
  const [markets, snapshots] = await Promise.all([
    listMarkets({ quote: address, sort: "volume" }),
    prisma.oracleSnapshot.findMany({ where: { asset: address.toLowerCase() }, orderBy: { timestamp: "desc" }, take: 288 }),
  ]);
  const volume24h = markets.reduce((s, m) => s + Number(m.volume24hUsd), 0);
  const liquidity = markets.reduce((s, m) => s + Number(m.liquidityUsd), 0);
  return json({
    asset,
    stats: { markets: markets.length, volume24hUsd: volume24h, liquidityUsd: liquidity, volumeTotalUsd: asset.volumeTotalUsd },
    markets,
    oracleHistory: snapshots.reverse(),
  });
}
