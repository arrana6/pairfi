import { transferDatabase } from "@/lib/intel/transfers/db";
import { Prisma } from "@/lib/generated/prisma/client";
import type { TransferScanStore } from "@/lib/agents/observations/transfer-scan";
import { persistTransferBatch } from "@/lib/intel/transfers/persist";
import { balancesFromTransfers } from "@/lib/agents/observations/balances";
import { MAX_TRANSFER_REPLAY } from "@/lib/intel/constants";

export function createPrismaTransferScanStore(): TransferScanStore {
  return {
    async getCursor(chainId, tokenAddress) {
      const { prisma } = await transferDatabase();
      const row = await prisma.tokenTransferCursor.findUnique({ where: { chainId_tokenAddress: { chainId, tokenAddress } } });
      return row ? { ...row, completeness: row.completeness === "complete" ? "complete" : "partial" } : null;
    },
    async rewind(chainId, tokenAddress, safeHead) {
      const { prisma, withTransferTransaction } = await transferDatabase();
      await withTransferTransaction(async () => {
        await prisma.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${chainId}:${tokenAddress}`}, 0))::text`;
        const key = { chainId, tokenAddress };
        const current = await prisma.tokenTransferCursor.findUnique({ where: { chainId_tokenAddress: key } });
        if (!current || current.indexedToBlock <= safeHead) return;
        await prisma.tokenTransfer.deleteMany({ where: { ...key, blockNumber: { gt: safeHead } } });
        await prisma.walletTokenBalance.deleteMany({ where: key });
        await prisma.walletObservation.deleteMany({ where: key });
        await prisma.holderSnapshot.deleteMany({ where: key });
        const remaining = await prisma.tokenTransfer.findMany({ where: key, orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }], take: MAX_TRANSFER_REPLAY + 1 });
        if (remaining.length > MAX_TRANSFER_REPLAY) throw new Error("Rewind requires replay from the configured token origin.");
        const balances = balancesFromTransfers(remaining.map((r) => ({ ...key, from: r.fromAddress, to: r.toAddress, amount: r.amount.toFixed(0), txHash: r.txHash, logIndex: r.logIndex, blockNumber: r.blockNumber.toString(), timestamp: r.timestamp.toISOString() })));
        if (balances.size) await prisma.walletTokenBalance.createMany({ data: [...balances.values()].map((r) => ({
          ...key, wallet: r.wallet, received: new Prisma.Decimal(r.received), sent: new Prisma.Decimal(r.sent), balance: new Prisma.Decimal(r.balance),
          inboundCount: r.inboundCount, outboundCount: r.outboundCount, firstObservedAt: new Date(r.firstObservedAt), latestObservedAt: new Date(r.latestObservedAt),
          latestTxHash: r.latestTxHash, latestBlock: BigInt(r.latestBlock), latestLogIndex: r.latestLogIndex, balanceDerivable: current.historyComplete && r.balanceDerivable,
        })) });
        await prisma.tokenTransferCursor.update({ where: { chainId_tokenAddress: key }, data: { indexedToBlock: safeHead, indexedBlockHash: null, historyComplete: current.startBlock === 0n && current.historyComplete, coveredTo: null, coveredFrom: null, completeness: "partial" } });
      });
    },
    async balancesFor(chainId, tokenAddress, wallets) {
      const { prisma } = await transferDatabase();
      const rows = await prisma.walletTokenBalance.findMany({ where: { chainId, tokenAddress, wallet: { in: wallets } } });
      return new Map(rows.map((r) => [r.wallet, { balance: r.balance.toFixed(0), derivable: r.balanceDerivable }]));
    },
    commit: persistTransferBatch,
  };
}
