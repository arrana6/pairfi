import { prisma } from "@/lib/db";
import { D } from "@/lib/analytics/math";
import { normalizeTokenAddress } from "@/lib/indexer/token-lookup";

export {
  INDEXING_WAIT_MESSAGE,
  TOKEN_NOT_FOUND_MESSAGE,
  checksumTokenAddress,
  launchMarketCanResolveStandaloneToken,
  normalizeTokenAddress,
  resolveTokenIndexingGate,
  tokenAddressesMatch,
  tokenLookupUserMessage,
} from "@/lib/indexer/token-lookup";
export type { TokenIndexingGate } from "@/lib/indexer/token-lookup";

export type LaunchedTokenRecord = {
  address: string;
  name: string;
  symbol: string;
  totalSupply: string;
  creator: string;
  createdAt: Date;
  txHash: string;
  blockNumber: bigint;
};

export async function upsertLaunchedToken(record: LaunchedTokenRecord, opts?: { fromEvent?: boolean }): Promise<{ created: boolean }> {
  const address = normalizeTokenAddress(record.address);
  const creator = normalizeTokenAddress(record.creator);
  const quarantine = await prisma.tokenQuarantine.findUnique({ where: { tokenAddress: address } });
  if (quarantine && quarantine.releasedAt == null) return { created: false };
  const existing = await prisma.token.findUnique({ where: { address } });
  if (existing) {
    if (opts?.fromEvent) {
      await prisma.token.update({
        where: { address },
        data: {
          name: record.name,
          symbol: record.symbol,
          totalSupply: D(record.totalSupply),
          creator,
        },
      });
    }
    return { created: false };
  }
  await prisma.token.create({
    data: {
      address,
      name: record.name,
      symbol: record.symbol,
      totalSupply: D(record.totalSupply),
      creator,
      createdAt: record.createdAt,
      txHash: record.txHash,
      blockNumber: record.blockNumber,
    },
  });
  return { created: true };
}

export async function findLaunchedToken(address: string) {
  const addr = normalizeTokenAddress(address);
  return prisma.token.findUnique({
    where: { address: addr },
    include: { metadata: true, pairs: { select: { pairId: true, quoteAsset: true, isPrimary: true, status: true } } },
  });
}
