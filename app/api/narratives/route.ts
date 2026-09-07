import { prisma } from "@/lib/db";
import { listMarkets } from "@/lib/api/markets";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Narrative index = liquidity-weighted average 24h return of member markets. */
export async function GET() {
  const narratives = await prisma.narrative.findMany({ include: { pairs: true }, orderBy: { name: "asc" } });
  const result = [];
  for (const n of narratives) {
    const markets = await listMarkets({ narrative: n.slug, sort: "volume" });
    const totalLiq = markets.reduce((s, m) => s + Number(m.liquidityUsd), 0);
    let index: number | null = null;
    if (markets.length && totalLiq > 0) {
      index = markets.reduce((s, m) => s + (Number(m.change24h ?? 0) * Number(m.liquidityUsd)) / totalLiq, 0);
    } else if (markets.length) {
      index = markets.reduce((s, m) => s + Number(m.change24h ?? 0), 0) / markets.length;
    }
    result.push({
      slug: n.slug,
      name: n.name,
      description: n.description,
      marketCount: markets.length,
      volume24hUsd: markets.reduce((s, m) => s + Number(m.volume24hUsd), 0),
      liquidityUsd: totalLiq,
      index24h: index,
      topMarkets: markets.slice(0, 4),
    });
  }
  return json({ narratives: result });
}
