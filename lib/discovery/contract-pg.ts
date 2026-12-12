/**
 * Contract catalog writes for the existing fenced transaction.
 * The poller does not call this while contract scanning is disabled.
 */
import type { Prisma } from "@/lib/generated/prisma/client";
import { WriterFenceRequired, WriterFenceStale, type WriterFence } from "@/lib/discovery/writer-fence";
import {
  applyContractBlocks,
  emptyContractDiscoveryState,
  rewindContractBlocks,
  type ContractBlockObservation,
  type ContractCoverageCursor,
  type ContractDiscoveryState,
  type ContractHeader,
  type ContractMetadataEvidence,
  type DiscoveredContractRow,
} from "@/lib/discovery/contract-creation";

export type Sql = {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<{ rows: T[] }>;
};

export function prismaQuery(tx: Prisma.TransactionClient): Sql {
  return {
    async query<T>(text: string, params: readonly unknown[] = []) {
      const rows = await tx.$queryRawUnsafe<T[]>(text, ...params);
      return { rows };
    },
  };
}

export async function persistContractObservations(
  tx: Prisma.TransactionClient,
  fence: WriterFence | null,
  blocks: readonly ContractBlockObservation[],
  metadata?: ReadonlyMap<string, ContractMetadataEvidence>,
): Promise<ContractCoverageCursor> {
  if (!fence) throw new WriterFenceRequired("Contract catalog writes require the discovery writer fence.");
  const state = await applyAndSave(prismaQuery(tx), fence.epoch, blocks, metadata);
  return state.cursor;
}

export async function loadContractState(sql: Sql): Promise<ContractDiscoveryState> {
  const contracts = await sql.query<ContractRow>(`
    SELECT "chainId","normalizedAddress","creationTxHash","creationBlock"::text,"creationBlockHash",
           "creationTxIndex","detectionSource","classification","metadataStatus","verificationState","canonicalStatus"
    FROM "DiscoveredContract" WHERE "chainId" = 4663 ORDER BY "creationBlock","creationTxIndex","normalizedAddress"`);
  const headers = await sql.query<HeaderRow>(`
    SELECT "number"::text,"hash","parentHash","receiptsSeen","tracesSeen"
    FROM "ContractDiscoveryHeader" WHERE "chainId" = 4663 ORDER BY "number"`);
  const cursor = await sql.query<CursorRow>(`
    SELECT "tipBlock"::text,"tipHash","lastReceiptBlock"::text,"exhaustiveBlock"::text,"traceSupport","completeness"
    FROM "ContractDiscoveryCursor" WHERE "chainId" = 4663`);
  const state = emptyContractDiscoveryState();
  state.contracts = contracts.rows.map(contractFrom);
  state.headers = headers.rows.map(headerFrom);
  const row = cursor.rows[0];
  if (row) {
    state.cursor = {
      chainId: 4663,
      tipBlock: big(row.tipBlock),
      tipHash: row.tipHash,
      lastReceiptBlock: big(row.lastReceiptBlock),
      exhaustiveBlock: big(row.exhaustiveBlock),
      traceSupport: row.traceSupport,
      completeness: row.completeness,
    };
  }
  return state;
}

export async function applyAndSave(
  sql: Sql,
  expectedEpoch: bigint,
  blocks: readonly ContractBlockObservation[],
  metadata: ReadonlyMap<string, ContractMetadataEvidence> = new Map(),
): Promise<ContractDiscoveryState> {
  await assertEpoch(sql, expectedEpoch);
  const state = await loadContractState(sql);
  applyContractBlocks(state, blocks, metadata);
  await saveContractState(sql, state);
  return state;
}

export async function rewindAndSave(
  sql: Sql,
  expectedEpoch: bigint,
  ancestor: { number: bigint; hash: string },
  replacement: readonly ContractBlockObservation[],
  metadata: ReadonlyMap<string, ContractMetadataEvidence> = new Map(),
): Promise<ContractDiscoveryState> {
  await assertEpoch(sql, expectedEpoch);
  const state = await loadContractState(sql);
  rewindContractBlocks(state, ancestor, replacement, metadata);
  await saveContractState(sql, state);
  return state;
}

async function assertEpoch(sql: Sql, expectedEpoch: bigint): Promise<void> {
  const rows = await sql.query<{ epoch: string | number | bigint }>(
    `SELECT epoch::text FROM discovery_writer_fence WHERE chain_id = $1 AND role = $2 FOR UPDATE`,
    [4663, "discovery-4663"],
  );
  const seen = rows.rows[0] ? BigInt(rows.rows[0].epoch) : null;
  if (seen == null || seen !== expectedEpoch) {
    throw new WriterFenceStale(
      `Discovery fence epoch ${seen?.toString() ?? "missing"} is not the claimed ${expectedEpoch.toString()}. Refusing the commit.`,
    );
  }
}

async function saveContractState(sql: Sql, state: ContractDiscoveryState): Promise<void> {
  await sql.query(`DELETE FROM "DiscoveredContract" WHERE "chainId" = 4663`);
  await sql.query(`DELETE FROM "ContractDiscoveryHeader" WHERE "chainId" = 4663`);
  for (const row of state.contracts) {
    await sql.query(
      `INSERT INTO "DiscoveredContract"
        ("chainId","normalizedAddress","creationTxHash","creationBlock","creationBlockHash","creationTxIndex",
         "detectionSource","classification","metadataStatus","verificationState","canonicalStatus")
       VALUES ($1,$2,$3,$4::bigint,$5,$6,$7,$8,$9,$10,$11)`,
      [
        row.chainId,
        row.normalizedAddress,
        row.creationTxHash,
        row.creationBlock.toString(),
        row.creationBlockHash,
        row.creationTxIndex,
        row.detectionSource,
        row.classification,
        row.metadataStatus,
        row.verificationState,
        row.canonicalStatus,
      ],
    );
  }
  for (const header of state.headers) {
    await sql.query(
      `INSERT INTO "ContractDiscoveryHeader" ("chainId","number","hash","parentHash","receiptsSeen","tracesSeen")
       VALUES (4663,$1::bigint,$2,$3,$4,$5)`,
      [header.number.toString(), header.hash, header.parentHash, header.receiptsSeen, header.tracesSeen],
    );
  }
  const cursor = state.cursor;
  await sql.query(
    `INSERT INTO "ContractDiscoveryCursor"
      ("chainId","tipBlock","tipHash","lastReceiptBlock","exhaustiveBlock","traceSupport","completeness")
     VALUES (4663,$1::bigint,$2,$3::bigint,$4::bigint,$5,$6)
     ON CONFLICT ("chainId") DO UPDATE SET
      "tipBlock"=excluded."tipBlock","tipHash"=excluded."tipHash",
      "lastReceiptBlock"=excluded."lastReceiptBlock","exhaustiveBlock"=excluded."exhaustiveBlock",
      "traceSupport"=excluded."traceSupport","completeness"=excluded."completeness","updatedAt"=CURRENT_TIMESTAMP`,
    [
      cursor.tipBlock?.toString() ?? null,
      cursor.tipHash,
      cursor.lastReceiptBlock?.toString() ?? null,
      cursor.exhaustiveBlock?.toString() ?? null,
      cursor.traceSupport,
      cursor.completeness,
    ],
  );
}

type ContractRow = {
  chainId: number;
  normalizedAddress: string;
  creationTxHash: string;
  creationBlock: string;
  creationBlockHash: string;
  creationTxIndex: number;
  detectionSource: DiscoveredContractRow["detectionSource"];
  classification: DiscoveredContractRow["classification"];
  metadataStatus: DiscoveredContractRow["metadataStatus"];
  verificationState: "unverified";
  canonicalStatus: DiscoveredContractRow["canonicalStatus"];
};

type HeaderRow = {
  number: string;
  hash: string;
  parentHash: string;
  receiptsSeen: boolean;
  tracesSeen: boolean;
};

type CursorRow = {
  tipBlock: string | null;
  tipHash: string | null;
  lastReceiptBlock: string | null;
  exhaustiveBlock: string | null;
  traceSupport: ContractCoverageCursor["traceSupport"];
  completeness: ContractCoverageCursor["completeness"];
};

function contractFrom(row: ContractRow): DiscoveredContractRow {
  return {
    chainId: 4663,
    normalizedAddress: row.normalizedAddress,
    creationTxHash: row.creationTxHash,
    creationBlock: BigInt(row.creationBlock),
    creationBlockHash: row.creationBlockHash,
    creationTxIndex: row.creationTxIndex,
    detectionSource: row.detectionSource,
    classification: row.classification,
    metadataStatus: row.metadataStatus,
    verificationState: "unverified",
    canonicalStatus: row.canonicalStatus,
    legitimacyProven: false,
    tradable: false,
  };
}

function headerFrom(row: HeaderRow): ContractHeader {
  return {
    number: BigInt(row.number),
    hash: row.hash,
    parentHash: row.parentHash,
    receiptsSeen: row.receiptsSeen,
    tracesSeen: row.tracesSeen,
  };
}

function big(value: string | null): bigint | null {
  return value == null ? null : BigInt(value);
}
