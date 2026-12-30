import type { SqlExecutor } from "../evidence/store";

export interface MonitoringEvaluationRecord {
  id: string;
  ownerId: string;
  ruleId: string;
  investigationId: string;
  triggered: boolean;
  reason: string;
  freshnessOk: boolean;
  coverageOk: boolean;
  createdAtMs: number;
}

export interface EvaluationStore {
  find(ownerId: string, ruleId: string, investigationId: string): Promise<MonitoringEvaluationRecord | null>;
  saveIdempotent(record: MonitoringEvaluationRecord): Promise<"inserted" | "existing">;
  listPendingPairs(limit: number): Promise<Array<{ ownerId: string; ruleId: string; investigationId: string }>>;
}

type RuleRow = { id: string; ownerId: string; chainId: number; venueId: string; poolId: string };
type InvestigationRow = { id: string; ownerId: string; chainId: number; venueId: string; poolId: string };

export function createSqlEvaluationStore(db: SqlExecutor): EvaluationStore {
  return {
    async find(ownerId, ruleId, investigationId) {
      const rows = await db.query<{
        id: string;
        ownerId: string;
        ruleId: string;
        investigationId: string;
        triggered: boolean;
        reason: string;
        freshnessOk: boolean;
        coverageOk: boolean;
        createdAt: string;
      }>(
        `SELECT "id","ownerId","ruleId","investigationId","triggered","reason","freshnessOk","coverageOk","createdAt"::text AS "createdAt"
         FROM "MarketMonitoringEvaluation"
         WHERE "ownerId" = $1 AND "ruleId" = $2 AND "investigationId" = $3`,
        [ownerId, ruleId, investigationId],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        ownerId: row.ownerId,
        ruleId: row.ruleId,
        investigationId: row.investigationId,
        triggered: row.triggered,
        reason: row.reason,
        freshnessOk: row.freshnessOk,
        coverageOk: row.coverageOk,
        createdAtMs: Date.parse(row.createdAt),
      };
    },
    async saveIdempotent(record) {
      const existing = await this.find(record.ownerId, record.ruleId, record.investigationId);
      if (existing) return "existing";
      try {
        await db.execute(
          `INSERT INTO "MarketMonitoringEvaluation"
            ("id","ownerId","ruleId","investigationId","triggered","reason","freshnessOk","coverageOk","createdAt")
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            record.id,
            record.ownerId,
            record.ruleId,
            record.investigationId,
            record.triggered,
            record.reason,
            record.freshnessOk,
            record.coverageOk,
            new Date(record.createdAtMs).toISOString(),
          ],
        );
        return "inserted";
      } catch (error) {
        // Concurrent insert of the same owner/rule/investigation key is treated as idempotent success.
        const again = await this.find(record.ownerId, record.ruleId, record.investigationId);
        if (again) return "existing";
        throw error;
      }
    },
    async listPendingPairs(limit) {
      const rules = await db.query<RuleRow>(
        `SELECT "id","ownerId","chainId","venueId","poolId" FROM "MarketMonitoringRule" ORDER BY "createdAt" ASC LIMIT $1`,
        [Math.max(limit * 4, limit)],
      );
      const pending: Array<{ ownerId: string; ruleId: string; investigationId: string }> = [];
      for (const rule of rules) {
        if (pending.length >= limit) break;
        const investigations = await db.query<InvestigationRow>(
          `SELECT "id","ownerId","chainId","venueId","poolId"
           FROM "MarketInvestigation"
           WHERE "ownerId" = $1 AND "chainId" = $2 AND "venueId" = $3 AND "poolId" = $4
           ORDER BY "createdAt" DESC
           LIMIT 5`,
          [rule.ownerId, rule.chainId, rule.venueId, rule.poolId],
        );
        for (const investigation of investigations) {
          if (pending.length >= limit) break;
          if (investigation.ownerId !== rule.ownerId) continue;
          const existing = await this.find(rule.ownerId, rule.id, investigation.id);
          if (existing) continue;
          pending.push({ ownerId: rule.ownerId, ruleId: rule.id, investigationId: investigation.id });
        }
      }
      return pending;
    },
  };
}

export function createMemoryEvaluationStore(
  seed: {
    rules?: Array<{ id: string; ownerId: string; chainId: number; venueId: string; poolId: string }>;
    investigations?: Array<{ id: string; ownerId: string; chainId: number; venueId: string; poolId: string }>;
  } = {},
): EvaluationStore & {
  records: MonitoringEvaluationRecord[];
  rules: NonNullable<typeof seed.rules>;
  investigations: NonNullable<typeof seed.investigations>;
} {
  const records: MonitoringEvaluationRecord[] = [];
  const rules = [...(seed.rules ?? [])];
  const investigations = [...(seed.investigations ?? [])];
  return {
    records,
    rules,
    investigations,
    async find(ownerId, ruleId, investigationId) {
      return records.find((row) => row.ownerId === ownerId && row.ruleId === ruleId && row.investigationId === investigationId) ?? null;
    },
    async saveIdempotent(record) {
      const existing = await this.find(record.ownerId, record.ruleId, record.investigationId);
      if (existing) return "existing";
      records.push({ ...record });
      return "inserted";
    },
    async listPendingPairs(limit) {
      const pending: Array<{ ownerId: string; ruleId: string; investigationId: string }> = [];
      for (const rule of rules) {
        for (const investigation of investigations) {
          if (pending.length >= limit) return pending;
          if (investigation.ownerId !== rule.ownerId) continue;
          if (investigation.chainId !== rule.chainId || investigation.venueId !== rule.venueId || investigation.poolId !== rule.poolId) continue;
          const existing = await this.find(rule.ownerId, rule.id, investigation.id);
          if (existing) continue;
          pending.push({ ownerId: rule.ownerId, ruleId: rule.id, investigationId: investigation.id });
        }
      }
      return pending;
    },
  };
}
