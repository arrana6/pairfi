/**
 * Durable PostgreSQL staging for normalized ingest records.
 *
 * This store is not a canonical table. Adapters and the receiver may write
 * here. They may not write CanonicalBlock, DiscoveryIndexerState, catalog,
 * swaps, liquidity, or history tables.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "pg";
import { assertNormalizedRecord, recordContentFingerprint, recordFingerprint } from "./normalize";
import { refuseCanonicalWrite, type StagingWriteResult } from "./staging";
import { DiscoveryIngestError, type NormalizedBlockRecord } from "./types";

function loadIngestStagingMigrationSql(): string {
  try {
    return readFileSync(join(process.cwd(), "docs/discovery/discovery-ingest-staging-v1.sql"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../docs/discovery/discovery-ingest-staging-v1.sql"),
    "utf8",
  );
}

export const INGEST_STAGING_MIGRATION_SQL = loadIngestStagingMigrationSql();

const ALLOWED_DATABASE = "dexomo_ingest_staging_test";

export async function assertDisposableStagingTarget(client: Client): Promise<void> {
  const identity = await client.query<{ name: string; port: number | null; version: string }>(
    "SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version",
  );
  const row = identity.rows[0];
  if (!row) throw new DiscoveryIngestError("staging-target", "Staging target identity is missing.");
  if (row.port == null || Number(row.port) === 5432) {
    throw new DiscoveryIngestError("staging-target", "Durable staging refuses port 5432 and Unix-socket sessions.");
  }
  if (row.name !== ALLOWED_DATABASE) {
    throw new DiscoveryIngestError("staging-target", `Durable staging refuses database ${row.name}.`);
  }
  if (Number(row.version) < 160000 || Number(row.version) >= 170000) {
    throw new DiscoveryIngestError("staging-target", "Durable staging requires PostgreSQL 16.");
  }
}

export async function applyDisposableStagingMigration(client: Client): Promise<void> {
  await assertDisposableStagingTarget(client);
  await client.query(INGEST_STAGING_MIGRATION_SQL);
}

function reviveLogs(logs: NormalizedBlockRecord["logs"]): NormalizedBlockRecord["logs"] {
  return logs.map((log) => ({
    ...log,
    blockNumber: BigInt(log.blockNumber),
  }));
}

function rowToRecord(row: Record<string, unknown>): NormalizedBlockRecord {
  return {
    chainId: Number(row.chainId),
    number: BigInt(String(row.number)),
    hash: String(row.hash),
    parentHash: String(row.parentHash),
    timestamp: BigInt(String(row.timestamp)),
    logs: reviveLogs(row.logs as NormalizedBlockRecord["logs"]),
    transactions: (row.transactions as NormalizedBlockRecord["transactions"]) ?? undefined,
    receiptsPresent: Boolean(row.receiptsPresent),
    source: row.source as NormalizedBlockRecord["source"],
    deliveryId: String(row.deliveryId),
    observedAt: new Date(String(row.observedAt)).toISOString(),
  };
}

export class PgIngestStaging {
  constructor(private readonly client: Client) {}

  private async ready(): Promise<void> {
    await assertDisposableStagingTarget(this.client);
  }

  async write(record: NormalizedBlockRecord): Promise<StagingWriteResult> {
    await this.ready();
    const normalized = assertNormalizedRecord(record);
    const fingerprint = recordFingerprint(normalized);
    const key = `${normalized.chainId}:${normalized.number}:${normalized.hash}:${normalized.source}`;
    await this.client.query("BEGIN");
    try {
      await this.client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${normalized.source}:${normalized.deliveryId}`]);
      await this.bindDelivery(normalized);
      const existing = await this.client.query<{ fingerprint: string }>(
        `SELECT fingerprint FROM "DiscoveryIngestStagingBlock"
         WHERE "chainId" = $1 AND number = $2 AND hash = $3 AND source = $4
         FOR UPDATE`,
        [normalized.chainId, normalized.number.toString(), normalized.hash, normalized.source],
      );
      if (existing.rows[0]) {
        if (existing.rows[0].fingerprint !== fingerprint) {
          throw new DiscoveryIngestError("staging-conflict", "Staging already holds a different payload for this block identity.");
        }
        await this.client.query("COMMIT");
        return { inserted: false, duplicate: true, key };
      }
      await this.client.query(
        `INSERT INTO "DiscoveryIngestStagingBlock"
          ("chainId", number, hash, "parentHash", timestamp, logs, transactions, "receiptsPresent", source, "deliveryId", "observedAt", fingerprint)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12)`,
        [
          normalized.chainId,
          normalized.number.toString(),
          normalized.hash,
          normalized.parentHash,
          normalized.timestamp.toString(),
          JSON.stringify(normalized.logs, (_key, value) => (typeof value === "bigint" ? value.toString() : value)),
          normalized.transactions ? JSON.stringify(normalized.transactions) : null,
          normalized.receiptsPresent,
          normalized.source,
          normalized.deliveryId,
          normalized.observedAt,
          fingerprint,
        ],
      );
      await this.client.query(
        `INSERT INTO "DiscoveryIngestProvenance" ("chainId", number, hash, source, "deliveryId", "observedAt")
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [normalized.chainId, normalized.number.toString(), normalized.hash, normalized.source, normalized.deliveryId, normalized.observedAt],
      );
      await this.client.query("COMMIT");
      return { inserted: true, duplicate: false, key };
    } catch (error) {
      await this.client.query("ROLLBACK");
      if (error instanceof DiscoveryIngestError) throw error;
      const code = typeof error === "object" && error && "code" in error ? String((error as { code?: string }).code) : "";
      if (code === "23505") {
        const reused = await this.client.query<{ number: string; hash: string }>(
          `SELECT number::text AS number, hash FROM "DiscoveryIngestDelivery" WHERE source = $1 AND "deliveryId" = $2`,
          [normalized.source, normalized.deliveryId],
        );
        if (reused.rows[0] && (reused.rows[0].hash !== normalized.hash || reused.rows[0].number !== normalized.number.toString())) {
          throw new DiscoveryIngestError("delivery-conflict", "deliveryId was reused for a different block identity.");
        }
        const existing = await this.client.query<{ fingerprint: string }>(
          `SELECT fingerprint FROM "DiscoveryIngestStagingBlock"
           WHERE "chainId" = $1 AND number = $2 AND hash = $3 AND source = $4`,
          [normalized.chainId, normalized.number.toString(), normalized.hash, normalized.source],
        );
        if (existing.rows[0]?.fingerprint === fingerprint) {
          return { inserted: false, duplicate: true, key };
        }
        throw new DiscoveryIngestError("staging-conflict", "Concurrent staging write conflicted with a different payload.");
      }
      throw error;
    }
  }

  private async bindDelivery(record: NormalizedBlockRecord): Promise<void> {
    await this.client.query(
      `INSERT INTO "DiscoveryIngestDelivery" (source, "deliveryId", "chainId", number, hash)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (source, "deliveryId") DO NOTHING`,
      [record.source, record.deliveryId, record.chainId, record.number.toString(), record.hash],
    );
    const bound = await this.client.query<{ number: string; hash: string }>(
      `SELECT number::text AS number, hash FROM "DiscoveryIngestDelivery" WHERE source = $1 AND "deliveryId" = $2 FOR UPDATE`,
      [record.source, record.deliveryId],
    );
    if (!bound.rows[0] || bound.rows[0].hash !== record.hash || bound.rows[0].number !== record.number.toString()) {
      throw new DiscoveryIngestError("delivery-conflict", "deliveryId was reused for a different block identity.");
    }
  }

  async markOrphan(chainId: number, number: bigint, hash: string): Promise<void> {
    await this.ready();
    await this.client.query(
      `UPDATE "DiscoveryIngestStagingBlock" SET orphan = true WHERE "chainId" = $1 AND number = $2 AND hash = $3`,
      [chainId, number.toString(), hash.toLowerCase()],
    );
  }

  async contiguous(chainId: number, from: bigint, to: bigint, source?: NormalizedBlockRecord["source"]): Promise<NormalizedBlockRecord[]> {
    await this.ready();
    const out: NormalizedBlockRecord[] = [];
    for (let number = from; number <= to; number += 1n) {
      const result = await this.client.query(
        `SELECT * FROM "DiscoveryIngestStagingBlock"
         WHERE "chainId" = $1 AND number = $2 AND orphan = false AND ($3::text IS NULL OR source = $3)`,
        [chainId, number.toString(), source ?? null],
      );
      if (result.rows.length === 0) {
        await this.recordGap(chainId, number, number, "staging-gap");
        throw new DiscoveryIngestError("staging-gap", `Staging is missing block ${number.toString()}.`);
      }
      const records = result.rows.map((row) => rowToRecord(row as Record<string, unknown>));
      const hashes = new Set(records.map((row) => row.hash));
      if (hashes.size !== 1) {
        throw new DiscoveryIngestError("staging-fork", `Staging has conflicting hashes at block ${number.toString()}.`);
      }
      const fingerprints = new Set(records.map((row) => recordContentFingerprint(row)));
      if (fingerprints.size !== 1) {
        throw new DiscoveryIngestError("staging-conflict", `Staging has conflicting payloads at block ${number.toString()}.`);
      }
      out.push(records[0]!);
    }
    return out;
  }

  async lastDurableBlock(chainId: number, source?: NormalizedBlockRecord["source"]): Promise<bigint | null> {
    await this.ready();
    const result = await this.client.query<{ last: string | null }>(
      `SELECT MAX(number)::text AS last FROM "DiscoveryIngestStagingBlock"
       WHERE "chainId" = $1 AND orphan = false AND ($2::text IS NULL OR source = $2)`,
      [chainId, source ?? null],
    );
    return result.rows[0]?.last ? BigInt(result.rows[0].last) : null;
  }

  async saveCheckpoint(chainId: number, kind: "historical" | "near-head" | "staging", lastBlock: bigint, hash: string): Promise<void> {
    await this.ready();
    const normalizedHash = hash.toLowerCase();
    const staged = await this.client.query(
      `SELECT 1 FROM "DiscoveryIngestStagingBlock"
       WHERE "chainId" = $1 AND number = $2 AND hash = $3 AND orphan = false`,
      [chainId, lastBlock.toString(), normalizedHash],
    );
    if (!staged.rowCount) {
      throw new DiscoveryIngestError("checkpoint-unbound", "Staging checkpoint hash is not present in durable staging.");
    }
    await this.client.query("BEGIN");
    try {
      await this.client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`checkpoint:${chainId}:${kind}`]);
      const current = await this.client.query<{ lastBlock: string; hash: string }>(
        `SELECT "lastBlock"::text AS "lastBlock", hash FROM "DiscoveryIngestStagingCheckpoint"
         WHERE "chainId" = $1 AND kind = $2 FOR UPDATE`,
        [chainId, kind],
      );
      const row = current.rows[0];
      if (row && lastBlock < BigInt(row.lastBlock)) {
        throw new DiscoveryIngestError("checkpoint-rewind", "Staging checkpoint refuses a rewind.");
      }
      if (row && lastBlock === BigInt(row.lastBlock) && row.hash !== normalizedHash) {
        throw new DiscoveryIngestError("checkpoint-hash-mismatch", "Staging checkpoint hash does not match the stored cursor.");
      }
      const written = await this.client.query(
        `INSERT INTO "DiscoveryIngestStagingCheckpoint" ("chainId", kind, "lastBlock", hash)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT ("chainId", kind) DO UPDATE SET "lastBlock" = EXCLUDED."lastBlock", hash = EXCLUDED.hash, "updatedAt" = now()
         WHERE "DiscoveryIngestStagingCheckpoint"."lastBlock" < EXCLUDED."lastBlock"
            OR ("DiscoveryIngestStagingCheckpoint"."lastBlock" = EXCLUDED."lastBlock"
                AND "DiscoveryIngestStagingCheckpoint".hash = EXCLUDED.hash)`,
        [chainId, kind, lastBlock.toString(), normalizedHash],
      );
      if (!written.rowCount) {
        throw new DiscoveryIngestError("checkpoint-rewind", "Staging checkpoint refuses a concurrent rewind or hash replacement.");
      }
      await this.client.query("COMMIT");
    } catch (error) {
      await this.client.query("ROLLBACK");
      throw error;
    }
  }

  async readCheckpoint(chainId: number, kind: "historical" | "near-head" | "staging"): Promise<{ lastBlock: bigint; hash: string } | null> {
    await this.ready();
    const result = await this.client.query<{ lastBlock: string; hash: string }>(
      `SELECT "lastBlock"::text AS "lastBlock", hash FROM "DiscoveryIngestStagingCheckpoint" WHERE "chainId" = $1 AND kind = $2`,
      [chainId, kind],
    );
    const row = result.rows[0];
    return row ? { lastBlock: BigInt(row.lastBlock), hash: row.hash } : null;
  }

  async recordGap(chainId: number, fromBlock: bigint, toBlock: bigint, reason: string): Promise<void> {
    await this.ready();
    await this.client.query(
      `INSERT INTO "DiscoveryIngestCoverageGap" ("chainId", "fromBlock", "toBlock", reason)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT ("chainId", "fromBlock", "toBlock") DO NOTHING`,
      [chainId, fromBlock.toString(), toBlock.toString(), reason],
    );
  }

  async readGap(chainId: number, fromBlock: bigint, toBlock: bigint): Promise<{ reason: string } | null> {
    await this.ready();
    const result = await this.client.query<{ reason: string }>(
      `SELECT reason FROM "DiscoveryIngestCoverageGap" WHERE "chainId" = $1 AND "fromBlock" = $2 AND "toBlock" = $3`,
      [chainId, fromBlock.toString(), toBlock.toString()],
    );
    return result.rows[0] ?? null;
  }

  refuseCanonical(target: string): never {
    return refuseCanonicalWrite(target);
  }
}
