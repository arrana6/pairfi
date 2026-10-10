import { transferDatabase } from "@/lib/intel/transfers/db";
import { deriveWalletSignals } from "@/lib/agents/observations/wallet-signals";
import { Prisma } from "@/lib/generated/prisma/client";
import { nextWalletBalance, type WalletBalanceDraft } from "@/lib/agents/observations/balances";
import { MAX_TRANSFER_REPLAY } from "@/lib/intel/constants";
import { censusFromTransfers } from "@/lib/intel/phase2/holders";
import { absentCoverage, humanAmount, selectNewTransfers, sortTransfers, transferKey, transferObservationDrafts } from "@/lib/intel/phase2/model";
import type { DyorBundle, StoredHolderSnapshot, StoredWalletBalance, TokenTransferFact, TransferCoverage } from "@/lib/intel/types";

const ZERO = "0x0000000000000000000000000000000000000000";

export function isMissingPhase2Table(err: unknown): boolean {
  const code = typeof err === "object" && err && "code" in err ? String((err as { code?: unknown }).code) : "";
  const message = err instanceof Error ? err.message : String(err);
  return code === "P2021" || /tokenTransfer|TokenTransfer|does not exist/i.test(message);
}

type Phase2Slice = Pick<DyorBundle, "transfers" | "transferCoverage" | "storedBalances" | "holderSnapshots">;

export async function loadStoredTransferContext(input: {
  chainId: number;
  tokenAddress: string;
  now: Date;
}): Promise<Phase2Slice> {
  const { prisma, withTransferTransaction } = await transferDatabase();
  return withTransferTransaction(async () => {
  const tokenAddress = input.tokenAddress.toLowerCase();
  await prisma.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.chainId}:${tokenAddress}`}, 0))::text`;
  const cursor = await prisma.tokenTransferCursor.findUnique({
    where: { chainId_tokenAddress: { chainId: input.chainId, tokenAddress } },
  });
  if (!cursor) return emptySlice();

  const total = await prisma.tokenTransfer.count({ where: { chainId: input.chainId, tokenAddress } });
  if (cursor.completeness === "complete" && cursor.historyComplete && total > 0 && total <= MAX_TRANSFER_REPLAY) {
    const rows = await prisma.tokenTransfer.findMany({
      where: { chainId: input.chainId, tokenAddress },
      orderBy: [{ timestamp: "asc" }, { blockNumber: "asc" }, { logIndex: "asc" }],
      take: MAX_TRANSFER_REPLAY,
    });
    return {
      transfers: rows.map(rowToFact),
      transferCoverage: {
        completeness: "complete",
        mode: "full_replay",
        coveredFrom: cursor.coveredFrom?.toISOString() ?? rows[0]?.timestamp.toISOString() ?? null,
        coveredTo: cursor.coveredTo?.toISOString() ?? rows.at(-1)?.timestamp.toISOString() ?? null,
        truncated: false,
      },
      storedBalances: null,
      holderSnapshots: [],
    };
  }

  const since = new Date(input.now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const windowCount = await prisma.tokenTransfer.count({
    where: { chainId: input.chainId, tokenAddress, timestamp: { gte: since } },
  });
  const truncated = windowCount > MAX_TRANSFER_REPLAY;
  const windowRows = truncated
    ? []
    : await prisma.tokenTransfer.findMany({
        where: { chainId: input.chainId, tokenAddress, timestamp: { gte: since } },
        orderBy: [{ timestamp: "asc" }, { logIndex: "asc" }],
        take: MAX_TRANSFER_REPLAY,
      });
  const balances =
    cursor.completeness === "complete" && cursor.historyComplete
      ? await prisma.walletTokenBalance.findMany({
          where: { chainId: input.chainId, tokenAddress },
          orderBy: { balance: "desc" },
          take: 50,
        })
      : [];
  const snapshots = await prisma.holderSnapshot.findMany({
    where: { chainId: input.chainId, tokenAddress },
    orderBy: { capturedAt: "desc" },
    take: 48,
  });
  const coverage: TransferCoverage = {
    completeness: cursor.completeness === "complete" && cursor.historyComplete ? "complete" : cursor.completeness === "partial" || cursor.completeness === "complete" ? "partial" : "absent",
    mode: truncated ? "absent" : cursor.completeness === "complete" && cursor.historyComplete ? "indexed_balances" : "window_only",
    coveredFrom: cursor.coveredFrom?.toISOString() ?? null,
    coveredTo: cursor.coveredTo?.toISOString() ?? null,
    truncated,
  };
  return {
    transfers: windowRows.map(rowToFact),
    transferCoverage: coverage.completeness === "absent" ? absentCoverage() : coverage,
    storedBalances: balances.map(balanceToStored),
    holderSnapshots: snapshots.map(snapshotToStored),
  };
  });
}

export async function persistTransferBatch(input: {
  chainId: number;
  tokenAddress: string;
  transfers: TokenTransferFact[];
  startBlock: bigint;
  indexedToBlock: bigint;
  fromBlock?: bigint;
  indexedBlockHash?: string | null;
  historyComplete?: boolean;
  completeness: "complete" | "partial";
  coveredFrom: Date | null;
  coveredTo: Date | null;
  totalSupplyRaw?: string | null;
  decimals?: number | null;
  poolAddresses?: string[];
  now?: Date;
}): Promise<{ inserted: number }> {
  const { prisma, withTransferTransaction } = await transferDatabase();
  return withTransferTransaction(async () => {
  const tokenAddress = input.tokenAddress.toLowerCase();
  await prisma.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.chainId}:${tokenAddress}`}, 0))::text`;
  const cursor = await prisma.tokenTransferCursor.findUnique({ where: { chainId_tokenAddress: { chainId: input.chainId, tokenAddress } } });
  if (cursor && input.indexedToBlock <= cursor.indexedToBlock) return { inserted: 0 };
  if (input.fromBlock !== undefined && input.fromBlock !== (cursor ? cursor.indexedToBlock + 1n : input.startBlock)) throw new Error("Transfer cursor changed; retry from its durable checkpoint.");
  const normalized = selectNewTransfers(
    input.transfers.filter((row) => row.chainId === input.chainId && row.tokenAddress.toLowerCase() === tokenAddress),
    [],
  );
  const existing = normalized.length ? await prisma.tokenTransfer.findMany({
    where: {
      chainId: input.chainId,
      OR: normalized.map((row) => ({ txHash: row.txHash, logIndex: row.logIndex })),
    },
    select: { txHash: true, logIndex: true, chainId: true },
  }) : [];
  const fresh = sortTransfers(selectNewTransfers(normalized, existing.map((row) => transferKey(row))));
  if (fresh.length) {
    await prisma.tokenTransfer.createMany({
      data: fresh.map((row) => ({
        chainId: row.chainId,
        tokenAddress,
        fromAddress: row.from,
        toAddress: row.to,
        amount: new Prisma.Decimal(row.amount),
        txHash: row.txHash,
        logIndex: row.logIndex,
        blockNumber: BigInt(row.blockNumber),
        timestamp: new Date(row.timestamp),
      })),
      skipDuplicates: true,
    });
    for (const row of fresh) {
      await applyBalance(row, input.historyComplete === true);
    }
  }
  await writeCursor(input, tokenAddress);
  await refreshDerived(input, tokenAddress);
  return { inserted: fresh.length };
  });
}

async function applyBalance(row: TokenTransferFact, historyComplete: boolean) {
  const { prisma } = await transferDatabase();
  if (row.from.toLowerCase() === row.to.toLowerCase()) return;
  const tokenAddress = row.tokenAddress.toLowerCase();
  const touch = async (wallet: string, direction: "in" | "out") => {
    if (wallet === ZERO) return;
    const where = { chainId_tokenAddress_wallet: { chainId: row.chainId, tokenAddress, wallet } };
    const current = await prisma.walletTokenBalance.findUnique({ where });
    const next = nextWalletBalance(current ? balanceDraftFromRow(current) : null, { ...row, tokenAddress }, wallet, direction);
    const data = {
      received: new Prisma.Decimal(next.received),
      sent: new Prisma.Decimal(next.sent),
      balance: new Prisma.Decimal(next.balance),
      inboundCount: next.inboundCount,
      outboundCount: next.outboundCount,
      latestObservedAt: new Date(next.latestObservedAt),
      latestTxHash: next.latestTxHash,
      latestBlock: BigInt(next.latestBlock),
      latestLogIndex: next.latestLogIndex,
      balanceDerivable: historyComplete && next.balanceDerivable,
    };
    if (!current) {
      await prisma.walletTokenBalance.create({
        data: { chainId: row.chainId, tokenAddress, wallet, ...data, firstObservedAt: new Date(next.firstObservedAt) },
      });
      return;
    }
    await prisma.walletTokenBalance.update({ where, data });
  };
  await touch(row.from, "out");
  await touch(row.to, "in");
}

function balanceDraftFromRow(row: {
  chainId: number;
  tokenAddress: string;
  wallet: string;
  received: Prisma.Decimal;
  sent: Prisma.Decimal;
  balance: Prisma.Decimal;
  inboundCount: number;
  outboundCount: number;
  firstObservedAt: Date;
  latestObservedAt: Date;
  latestTxHash: string | null;
  latestBlock: bigint | null;
  latestLogIndex: number | null;
  balanceDerivable: boolean;
}): WalletBalanceDraft {
  return {
    chainId: row.chainId,
    tokenAddress: row.tokenAddress,
    wallet: row.wallet,
    received: row.received.toFixed(0),
    sent: row.sent.toFixed(0),
    balance: row.balance.toFixed(0),
    inboundCount: row.inboundCount,
    outboundCount: row.outboundCount,
    firstObservedAt: row.firstObservedAt.toISOString(),
    latestObservedAt: row.latestObservedAt.toISOString(),
    latestTxHash: row.latestTxHash ?? "",
    latestBlock: row.latestBlock?.toString() ?? "0",
    latestLogIndex: row.latestLogIndex ?? 0,
    balanceDerivable: row.balanceDerivable,
  };
}

async function writeCursor(
  input: {
    chainId: number;
    startBlock: bigint;
    indexedToBlock: bigint;
    indexedBlockHash?: string | null;
    historyComplete?: boolean;
    completeness: "complete" | "partial";
    coveredFrom: Date | null;
    coveredTo: Date | null;
  },
  tokenAddress: string,
) {
  const { prisma } = await transferDatabase();
  await prisma.tokenTransferCursor.upsert({
    where: { chainId_tokenAddress: { chainId: input.chainId, tokenAddress } },
    create: {
      chainId: input.chainId,
      tokenAddress,
      startBlock: input.startBlock,
      indexedToBlock: input.indexedToBlock,
      indexedBlockHash: input.indexedBlockHash ?? null,
      historyComplete: input.historyComplete ?? false,
      coveredFrom: input.coveredFrom,
      coveredTo: input.coveredTo,
      completeness: input.completeness,
    },
    update: {
      indexedToBlock: input.indexedToBlock,
      indexedBlockHash: input.indexedBlockHash ?? null,
      historyComplete: input.historyComplete ?? false,
      coveredFrom: input.coveredFrom,
      coveredTo: input.coveredTo,
      completeness: input.completeness,
    },
  });
}

async function refreshDerived(
  input: {
    chainId: number;
    decimals?: number | null;
    totalSupplyRaw?: string | null;
    poolAddresses?: string[];
    now?: Date;
    historyComplete?: boolean;
    completeness?: string;
  },
  tokenAddress: string,
) {
  const { prisma } = await transferDatabase();
  const count = await prisma.tokenTransfer.count({ where: { chainId: input.chainId, tokenAddress } });
  if (count > MAX_TRANSFER_REPLAY) {
    await prisma.walletObservation.deleteMany({ where: { chainId: input.chainId, tokenAddress } });
    return;
  }
  const rows = await prisma.tokenTransfer.findMany({
    where: { chainId: input.chainId, tokenAddress },
    orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
  });
  const facts = rows.map(rowToFact);
  const now = input.now ?? new Date();
  const drafts = transferObservationDrafts({
    transfers: facts,
    now,
    windowId: "24h",
    poolAddresses: input.poolAddresses,
    totalSupplyRaw: input.totalSupplyRaw,
    decimals: input.decimals ?? null,
  });
  await prisma.walletObservation.deleteMany({ where: { chainId: input.chainId, tokenAddress, window: "24h" } });
  if (drafts.length) {
    await prisma.walletObservation.createMany({
      data: drafts.map((row) => ({
        chainId: input.chainId,
        tokenAddress,
        wallet: row.wallet,
        classification: row.classification,
        window: "24h",
        observedAt: new Date(row.timestamp),
        netFlow: new Prisma.Decimal(row.netFlowRaw),
        txHash: row.txHash,
        blockNumber: BigInt(row.blockNumber),
        logIndex: row.logIndex,
        evidenceJson: {
          txHash: row.txHash,
          wallet: row.wallet,
          blockNumber: row.blockNumber,
          timestamp: row.timestamp,
          tokenAddress,
          source: "PAIRFI_INDEX",
          classification: row.classification,
        },
      })),
    });
  }
  const signals = ([1, 6, 24] as const).flatMap((windowHours) => deriveWalletSignals({ transfers: facts, now, windowHours, decimals: input.decimals ?? null, totalSupplyRaw: input.totalSupplyRaw, poolAddresses: input.poolAddresses, historyComplete: input.historyComplete }));
  await prisma.walletObservation.deleteMany({ where: { chainId: input.chainId, tokenAddress, window: { startsWith: "agents:" } } });
  if (signals.length) await prisma.walletObservation.createMany({ data: signals.map((row) => ({
    chainId: input.chainId, tokenAddress, wallet: row.wallet, classification: row.classification, window: row.window,
    observedAt: new Date(row.observedAt), netFlow: new Prisma.Decimal(row.netFlow), txHash: row.txHash,
    blockNumber: BigInt(row.blockNumber), logIndex: row.logIndex,
    evidenceJson: { source: "TRANSFER", classification: row.classification, ...row.evidence },
  })) });
  const anyIncomplete = await prisma.walletTokenBalance.count({
    where: { chainId: input.chainId, tokenAddress, balanceDerivable: false },
  });
  const census =
    !input.historyComplete || input.completeness !== "complete" || anyIncomplete || input.decimals == null
      ? null
      : censusFromTransfers({
          transfers: facts,
          decimals: input.decimals ?? null,
          totalSupplyHuman: input.totalSupplyRaw ? humanAmount(input.totalSupplyRaw, input.decimals) : null,
        });
  const snapshot = {
    holderCount: census?.complete ? census.holderCount : null,
    top10Concentration: census?.top10ShareOfSupply ? new Prisma.Decimal(census.top10ShareOfSupply) : null,
    top20Concentration: census?.top20ShareOfSupply ? new Prisma.Decimal(census.top20ShareOfSupply) : null,
    completeness: census?.complete ? "complete" : "partial",
    source: "PAIRFI_INDEX",
  };
  await prisma.holderSnapshot.upsert({
    where: { chainId_tokenAddress_capturedAt: { chainId: input.chainId, tokenAddress, capturedAt: now } },
    update: snapshot,
    create: { chainId: input.chainId, tokenAddress, capturedAt: now, ...snapshot },
  });
}

function emptySlice(): Phase2Slice {
  return {
    transfers: [],
    transferCoverage: absentCoverage(),
    storedBalances: null,
    holderSnapshots: [],
  };
}

function rowToFact(row: {
  chainId: number;
  tokenAddress: string;
  fromAddress: string;
  toAddress: string;
  amount: Prisma.Decimal;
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

function balanceToStored(row: {
  wallet: string;
  balance: Prisma.Decimal;
  received: Prisma.Decimal;
  sent: Prisma.Decimal;
  firstObservedAt: Date;
  latestObservedAt: Date;
  balanceDerivable: boolean;
  latestTxHash: string | null;
  latestBlock: bigint | null;
  latestLogIndex: number | null;
}): StoredWalletBalance {
  return {
    wallet: row.wallet,
    balance: row.balance.toFixed(0),
    received: row.received.toFixed(0),
    sent: row.sent.toFixed(0),
    firstObservedAt: row.firstObservedAt.toISOString(),
    latestObservedAt: row.latestObservedAt.toISOString(),
    derivable: row.balanceDerivable,
    latestTxHash: row.latestTxHash,
    latestBlock: row.latestBlock?.toString() ?? null,
    latestLogIndex: row.latestLogIndex,
  };
}

function snapshotToStored(row: {
  capturedAt: Date;
  holderCount: number | null;
  top10Concentration: Prisma.Decimal | null;
  top20Concentration: Prisma.Decimal | null;
  completeness: string;
}): StoredHolderSnapshot {
  return {
    capturedAt: row.capturedAt.toISOString(),
    holderCount: row.holderCount,
    top10Concentration: row.top10Concentration?.toFixed() ?? null,
    top20Concentration: row.top20Concentration?.toFixed() ?? null,
    completeness: row.completeness === "complete" ? "complete" : "partial",
  };
}
