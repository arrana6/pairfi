/**
 * Targeted removal of DEXOMO Preview seed fixtures (0xf1eed0… / PVC, PV2, PV4).
 * Does not wipe Pair/Token/Trade tables and does not touch official 46630 WETH/USDG.
 */
import type { PrismaClient } from "@/lib/generated/prisma/client";
import { PREVIEW_QUOTE, previewSeedUpsertKeys } from "@/lib/preview/seed-fixtures";

export type PreviewUnseedReport = {
  pairNarratives: number;
  v4Sidecars: number;
  protocolFees: number;
  trades: number;
  holders: number;
  positions: number;
  snapshots: number;
  riskAlerts: number;
  oracleSnapshots: number;
  pairs: number;
  metadata: number;
  tokens: number;
  assets: number;
};

export async function unseedPreviewFixtures(prisma: PrismaClient): Promise<PreviewUnseedReport> {
  const keys = previewSeedUpsertKeys();
  const pairIds = keys.pairs;
  const tokens = keys.tokens;
  const metadataIds = keys.metadata;
  const assets = keys.assets;
  const quote = PREVIEW_QUOTE.address.toLowerCase();

  const report: PreviewUnseedReport = {
    pairNarratives: 0,
    v4Sidecars: 0,
    protocolFees: 0,
    trades: 0,
    holders: 0,
    positions: 0,
    snapshots: 0,
    riskAlerts: 0,
    oracleSnapshots: 0,
    pairs: 0,
    metadata: 0,
    tokens: 0,
    assets: 0,
  };

  await prisma.$transaction(async (tx) => {
    report.pairNarratives = (await tx.pairNarrative.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.v4Sidecars = (await tx.pairV4Graduation.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.protocolFees = (await tx.protocolFeeEvent.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.trades = (await tx.trade.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.holders = (await tx.holder.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.positions = (await tx.position.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.snapshots = (await tx.priceSnapshot.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.riskAlerts = (
      await tx.riskAlert.deleteMany({
        where: { OR: [{ pairId: { in: pairIds } }, { asset: { in: assets } }] },
      })
    ).count;
    report.oracleSnapshots = (await tx.oracleSnapshot.deleteMany({ where: { asset: { in: assets } } })).count;
    report.pairs = (await tx.pair.deleteMany({ where: { pairId: { in: pairIds } } })).count;
    report.metadata = (
      await tx.tokenMetadata.deleteMany({
        where: { OR: [{ id: { in: metadataIds } }, { tokenAddress: { in: tokens } }] },
      })
    ).count;
    report.tokens = (await tx.token.deleteMany({ where: { address: { in: tokens } } })).count;

    const leftoverOnQuote = await tx.pair.count({ where: { quoteAsset: quote } });
    if (leftoverOnQuote === 0) {
      report.assets = (await tx.asset.deleteMany({ where: { address: { in: assets } } })).count;
    }
  });

  return report;
}
