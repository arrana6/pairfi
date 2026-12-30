import type { IntelligenceReport, MarketKey } from "./types";

export interface StoredInvestigation {
  id: string;
  ownerId: string;
  idempotencyKey: string | null;
  createdAtMs: number;
  report: IntelligenceReport;
}

export interface MonitoringRule {
  id: string;
  ownerId: string;
  market: MarketKey;
  kind: "indexer-not-healthy" | "quote-volume-change-bps";
  thresholdBps: number | null;
  createdAtMs: number;
}

export interface InvestigationStore {
  kind: "sql" | "memory";
  save(record: StoredInvestigation): Promise<void>;
  get(ownerId: string, id: string): Promise<StoredInvestigation | null>;
  list(ownerId: string, limit: number): Promise<StoredInvestigation[]>;
  countSince(ownerId: string, sinceMs: number): Promise<number>;
  findIdempotent(ownerId: string, key: string): Promise<StoredInvestigation | null>;
  saveRule(rule: MonitoringRule): Promise<void>;
  listRules(ownerId: string): Promise<MonitoringRule[]>;
  getRule(ownerId: string, id: string): Promise<MonitoringRule | null>;
}

export interface SqlExecutor {
  query<T>(text: string, params: unknown[]): Promise<T[]>;
  execute(text: string, params: unknown[]): Promise<void>;
  transaction?<T>(run: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export class MemoryInvestigationStore implements InvestigationStore {
  readonly kind = "memory" as const;
  private readonly investigations: StoredInvestigation[] = [];
  private readonly rules: MonitoringRule[] = [];

  async save(record: StoredInvestigation): Promise<void> {
    const index = this.investigations.findIndex((item) => item.id === record.id && item.ownerId === record.ownerId);
    if (index >= 0) this.investigations[index] = structuredClone(record);
    else this.investigations.push(structuredClone(record));
  }
  async get(ownerId: string, id: string): Promise<StoredInvestigation | null> {
    const found = this.investigations.find((record) => record.id === id && record.ownerId === ownerId);
    return found ? structuredClone(found) : null;
  }
  async list(ownerId: string, limit: number): Promise<StoredInvestigation[]> {
    return this.investigations
      .filter((record) => record.ownerId === ownerId)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, limit)
      .map((record) => structuredClone(record));
  }
  async countSince(ownerId: string, sinceMs: number): Promise<number> {
    return this.investigations.filter((record) => record.ownerId === ownerId && record.createdAtMs >= sinceMs).length;
  }
  async findIdempotent(ownerId: string, key: string): Promise<StoredInvestigation | null> {
    const found = this.investigations.find((record) => record.ownerId === ownerId && record.idempotencyKey === key);
    return found ? structuredClone(found) : null;
  }
  async saveRule(rule: MonitoringRule): Promise<void> {
    this.rules.push(structuredClone(rule));
  }
  async listRules(ownerId: string): Promise<MonitoringRule[]> {
    return this.rules.filter((rule) => rule.ownerId === ownerId).map((rule) => structuredClone(rule));
  }
  async getRule(ownerId: string, id: string): Promise<MonitoringRule | null> {
    const found = this.rules.find((rule) => rule.ownerId === ownerId && rule.id === id);
    return found ? structuredClone(found) : null;
  }
}

function reportFromRow(row: { reportJson: string | IntelligenceReport; createdAt?: string }): StoredInvestigation | null {
  const report = typeof row.reportJson === "string" ? (JSON.parse(row.reportJson) as IntelligenceReport) : row.reportJson;
  if (!report?.id || !report.ownerId) return null;
  return { id: report.id, ownerId: report.ownerId, idempotencyKey: null, createdAtMs: Date.parse(row.createdAt ?? "") || report.generatedAtMs, report };
}

export function createSqlInvestigationStore(db: SqlExecutor): InvestigationStore {
  return {
    kind: "sql",
    async save(record) {
      const write = async (executor: SqlExecutor) => {
      const existing = await executor.query<{ id: string }>(`SELECT "id" FROM "MarketInvestigation" WHERE "id" = $1 AND "ownerId" = $2`, [record.id, record.ownerId]);
      if (existing.length > 0) {
        await executor.execute(
          `UPDATE "MarketInvestigation" SET "status" = $3, "windowStart" = $4, "windowEnd" = $5, "completedAt" = $6, "reportJson" = $7::jsonb WHERE "id" = $1 AND "ownerId" = $2`,
          [
            record.id,
            record.ownerId,
            record.report.status,
            new Date(record.report.window.current.startMs).toISOString(),
            new Date(record.report.window.current.endMs).toISOString(),
            new Date(record.report.generatedAtMs).toISOString(),
            JSON.stringify(record.report),
          ],
        );
        await executor.execute(`DELETE FROM "MarketInvestigationEvidence" WHERE "investigationId" = $1`, [record.id]);
      } else await executor.execute(
        `INSERT INTO "MarketInvestigation" ("id","ownerId","idempotencyKey","chainId","venueId","poolId","status","windowStart","windowEnd","createdAt","completedAt","reportJson") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
        [
          record.id,
          record.ownerId,
          record.idempotencyKey,
          record.report.market.chainId,
          record.report.market.venueId,
          record.report.market.poolId,
          record.report.status,
          new Date(record.report.window.current.startMs).toISOString(),
          new Date(record.report.window.current.endMs).toISOString(),
          new Date(record.createdAtMs).toISOString(),
          new Date(record.report.generatedAtMs).toISOString(),
          JSON.stringify(record.report),
        ],
      );
      for (const evidence of record.report.evidence) {
        await executor.execute(
          `INSERT INTO "MarketInvestigationEvidence" ("id","investigationId","evidenceKey","category","recordJson") VALUES ($1,$2,$3,$4,$5::jsonb)`,
          [crypto.randomUUID(), record.id, evidence.id, evidence.category, JSON.stringify(evidence)],
        );
      }
      };
      if (db.transaction) await db.transaction(write);
      else await write(db);
    },
    async get(ownerId, id) {
      const rows = await db.query<{ reportJson: string; createdAt: string }>(
        `SELECT "reportJson"::text AS "reportJson", "createdAt"::text AS "createdAt" FROM "MarketInvestigation" WHERE "id" = $1 AND "ownerId" = $2`,
        [id, ownerId],
      );
      const row = rows[0];
      return row ? reportFromRow(row) : null;
    },
    async list(ownerId, limit) {
      const rows = await db.query<{ reportJson: string; createdAt: string }>(
        `SELECT "reportJson"::text AS "reportJson", "createdAt"::text AS "createdAt" FROM "MarketInvestigation" WHERE "ownerId" = $1 ORDER BY "createdAt" DESC LIMIT $2`,
        [ownerId, limit],
      );
      return rows.flatMap((row) => {
        const parsed = reportFromRow(row);
        return parsed ? [parsed] : [];
      });
    },
    async countSince(ownerId, sinceMs) {
      const rows = await db.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM "MarketInvestigation" WHERE "ownerId" = $1 AND "createdAt" >= $2`,
        [ownerId, new Date(sinceMs).toISOString()],
      );
      return Number(rows[0]?.count ?? 0);
    },
    async findIdempotent(ownerId, key) {
      const rows = await db.query<{ reportJson: string; createdAt: string }>(
        `SELECT "reportJson"::text AS "reportJson", "createdAt"::text AS "createdAt" FROM "MarketInvestigation" WHERE "ownerId" = $1 AND "idempotencyKey" = $2`,
        [ownerId, key],
      );
      const row = rows[0];
      return row ? reportFromRow(row) : null;
    },
    async saveRule(rule) {
      await db.execute(
        `INSERT INTO "MarketMonitoringRule" ("id","ownerId","chainId","venueId","poolId","kind","thresholdBps","createdAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [rule.id, rule.ownerId, rule.market.chainId, rule.market.venueId, rule.market.poolId, rule.kind, rule.thresholdBps, new Date(rule.createdAtMs).toISOString()],
      );
    },
    async listRules(ownerId) {
      const rows = await db.query<{ id: string; ownerId: string; chainId: number; venueId: MonitoringRule["market"]["venueId"]; poolId: string; kind: MonitoringRule["kind"]; thresholdBps: number | null; createdAt: string }>(
        `SELECT "id","ownerId","chainId","venueId","poolId","kind","thresholdBps","createdAt"::text AS "createdAt" FROM "MarketMonitoringRule" WHERE "ownerId" = $1 ORDER BY "createdAt" DESC`,
        [ownerId],
      );
      return rows.filter((row) => row.chainId === 4663).map((row) => ({
        id: row.id,
        ownerId: row.ownerId,
        market: { chainId: 4663 as const, venueId: row.venueId, poolId: row.poolId },
        kind: row.kind,
        thresholdBps: row.thresholdBps,
        createdAtMs: Date.parse(row.createdAt),
      }));
    },
    async getRule(ownerId, id) {
      const rows = await this.listRules(ownerId);
      return rows.find((rule) => rule.id === id) ?? null;
    },
  };
}
