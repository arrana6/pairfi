import { withNativeApi } from "@/lib/native-api";
import { prisma } from "@/lib/db";
import { json } from "@/lib/api/serialize";
import { isDemoData } from "@/lib/data/mode";
import { indexerFollowsLiveFactory } from "@/lib/indexer/live-factory";

export const dynamic = "force-dynamic";

async function localGET() {
  if (!isDemoData()) return json({ tokens: [] });
  if (!(await indexerFollowsLiveFactory())) return json({ tokens: [] });
  const tokens = await prisma.token.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { metadata: true, _count: { select: { pairs: true } }, pairs: { select: { pairId: true, isPrimary: true, quoteAsset: true, quote: { select: { symbol: true } } } } },
  });
  return json({
    tokens: tokens.map((t) => ({
      address: t.address,
      name: t.name,
      symbol: t.symbol,
      creator: t.creator,
      createdAt: t.createdAt.toISOString(),
      logoUrl: t.metadata?.logoUrl ?? null,
      marketCount: t._count.pairs,
      markets: t.pairs.map((p) => ({
        pairId: p.pairId,
        quote: p.quote.symbol,
        isPrimary: p.isPrimary,
      })),
    })),
  });
}

export const GET = withNativeApi(localGET);
