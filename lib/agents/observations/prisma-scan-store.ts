import { Prisma } from "@/lib/generated/prisma/client";
import { balancesFromTransfers } from "@/lib/agents/observations/balances";
import { rewoundCursor, type ScanCursor } from "@/lib/agents/observations/scan-plan";
import type { TransferScanStore } from "@/lib/agents/observations/transfer-scan";
import { AGENT_OBSERVATION_WINDOW } from "@/lib/agents/observations/types";
import { deriveWalletSignals } from "@/lib/agents/observations/wallet-signals";
import { MAX_TRANSFER_REPLAY } from "@/lib/intel/constants";
import { sortTransfers } from "@/lib/intel/phase2/model";
import { persistTransferBatch } from "@/lib/intel/transfers/persist";
import type { TokenTransferFact } from "@/lib/intel/types";

/** Prisma checkpoint store. Reuses TokenTransfer, TokenTransferCursor, and wallet tables. */
export function createPrismaTransferScanStore(): TransferScanStore {
  return {
    async getCursor(chainId, tokenAddress) {
      const { prisma } = await import("@/lib/db");
      const row = await prisma.tokenTransferCursor.findUnique({
        where: { chainId_tokenAddress: { chainId, tokenAddress: tokenAddress.toLowerCase() } },
      });
      if (!row) return null;
      return {
        chainId: row.chainId,
        tokenAddress: row.tokenAddress,
        startBlock: row.startBlock,
        indexedToBlock: row.indexedToBlock,
        coveredFrom: row.coveredFrom,
        coveredTo: row.coveredTo,
        completeness: row.completeness === "complete" ? "complete" : "partial",
      };
    },
    async rewind(chainId, tokenAddress, safeHead) {
      const { prisma } = await import("@/lib/db");
      const token = tokenAddress.toLowerCase();
      const current = await prisma.tokenTransferCursor.findUnique({
        where: { chainId_tokenAddress: { chainId, tokenAddress: token } },
      });
      if (!current || current.indexedToBlock <= safeHead) return;
      const cursor = rewoundCursor(toCursor(current), safeHead);
      await prisma.tokenTransfer.deleteMany({
        where: { chainId, tokenAddress: token, blockNumber: { gt: cursor.indexedToBlock } },
      });
      const remaining = await prisma.tokenTransfer.findMany({
        where: { chainId, tokenAddress: token },
        orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        take: MAX_TRANSFER_REPLAY + 1,
      });
      if (remaining.length <= MAX_TRANSFER_REPLAY) {
        await prisma.walletTokenBalance.deleteMany({ where: { chainId, tokenAddress: token } });
        const rebuilt = balancesFromTransfers(sortTransfers(remaining.map(rowToFact)));
        const data = [...rebuilt.values()].map((row) => ({
          chainId: row.chainId,
          tokenAddress: row.tokenAddress,
          wallet: row.wallet,
          received: new Prisma.Decimal(row.received),
          sent: new Prisma.Decimal(row.sent),
          balance: new Prisma.Decimal(row.balance),
          inboundCount: row.inboundCount,
          outboundCount: row.outboundCount,
          firstObservedAt: new Date(row.firstObservedAt),
          latestObservedAt: new Date(row.latestObservedAt),
          latestTxHash: row.latestTxHash,
          latestBlock: BigInt(row.latestBlock),
          latestLogIndex: row.latestLogIndex,
          balanceDerivable: row.balanceDerivable,
        }));
        if (data.length) await prisma.walletTokenBalance.createMany({ data });
      } else {
        await prisma.walletTokenBalance.updateMany({
          where: { chainId, tokenAddress: token, latestBlock: { gt: cursor.indexedToBlock } },
          data: { balanceDerivable: false },
        });
      }
      await prisma.tokenTransferCursor.update({
        where: { chainId_tokenAddress: { chainId, tokenAddress: token } },
        data: { indexedToBlock: cursor.indexedToBlock, completeness: "partial" },
      });
    },
    async balancesFor(chainId, tokenAddress, wallets) {
      const { prisma } = await import("@/lib/db");
      if (!wallets.length) return new Map();
      const rows = await prisma.walletTokenBalance.findMany({
        where: { chainId, tokenAddress: tokenAddress.toLowerCase(), wallet: { in: wallets } },
      });
      return new Map(rows.map((row) => [row.wallet, { balance: row.balance.toFixed(0), derivable: row.balanceDerivable }] as const));
    },
    async commit(input) {
      const inserted = await persistTransferBatch({
        chainId: input.chainId,
        tokenAddress: input.tokenAddress,
        transfers: input.transfers,
        startBlock: input.startBlock,
        indexedToBlock: input.indexedToBlock,
        completeness: input.completeness,
        coveredFrom: input.coveredFrom,
        coveredTo: input.coveredTo,
        totalSupplyRaw: input.totalSupplyRaw,
        decimals: input.decimals,
        poolAddresses: input.poolAddresses,
        now: input.now,
      });
      return inserted;
    },
    async finalize(input) {
      const { prisma } = await import("@/lib/db");
      const tokenAddress = input.tokenAddress.toLowerCase();
      const rows = await prisma.tokenTransfer.findMany({
        where: { chainId: input.chainId, tokenAddress },
        orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        take: MAX_TRANSFER_REPLAY + 1,
      });
      if (rows.length > MAX_TRANSFER_REPLAY) return;
      const signals = deriveWalletSignals({
        transfers: sortTransfers(rows.map(rowToFact)),
        now: input.now,
        decimals: input.decimals,
        totalSupplyRaw: input.totalSupplyRaw,
        poolAddresses: input.poolAddresses,
      });
      await prisma.walletObservation.deleteMany({ where: { chainId: input.chainId, tokenAddress, window: AGENT_OBSERVATION_WINDOW } });
      if (!signals.length) return;
      await prisma.walletObservation.createMany({
        data: signals.map((row) => ({
          chainId: row.chainId,
          tokenAddress,
          wallet: row.wallet,
          classification: row.classification,
          window: row.window,
          observedAt: new Date(row.observedAt),
          netFlow: new Prisma.Decimal(row.netFlow),
          txHash: row.txHash,
          blockNumber: BigInt(row.blockNumber),
          logIndex: row.logIndex,
          evidenceJson: {
            source: "TRANSFER",
            classification: row.classification,
            wallet: row.wallet,
            txHash: row.txHash,
            blockNumber: row.blockNumber,
            timestamp: row.observedAt,
            note: "Activity classification from indexed transfers.",
          },
        })),
      });
    },
  };
}

function toCursor(row: {
  chainId: number;
  tokenAddress: string;
  startBlock: bigint;
  indexedToBlock: bigint;
  coveredFrom: Date | null;
  coveredTo: Date | null;
  completeness: string;
}): ScanCursor {
  return {
    chainId: row.chainId,
    tokenAddress: row.tokenAddress,
    startBlock: row.startBlock,
    indexedToBlock: row.indexedToBlock,
    coveredFrom: row.coveredFrom,
    coveredTo: row.coveredTo,
    completeness: row.completeness === "complete" ? "complete" : "partial",
  };
}

function rowToFact(row: {
  chainId: number;
  tokenAddress: string;
  fromAddress: string;
  toAddress: string;
  amount: { toFixed(digits?: number): string };
  txHash: string;
  logIndex: number;
  blockNumber: bigint;
  timestamp: Date;
}): TokenTransferFact {
  return {
    chainId: row.chainId,
    tokenAddress: row.tokenAddress,
    from: row.fromAddress,
    to: row.toAddress,
    amount: row.amount.toFixed(0),
    txHash: row.txHash,
    logIndex: row.logIndex,
    blockNumber: row.blockNumber.toString(),
    timestamp: row.timestamp.toISOString(),
  };
}
