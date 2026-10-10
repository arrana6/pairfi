import type { Prisma } from "@/lib/generated/prisma/client";
import { checkActiveLimit, lockAgentOwner } from "@/lib/agents/runtime/limits";
import { agentsDatabase, withAgentsTransaction } from "@/lib/agents/db";
import { isActivityKind } from "@/lib/agents/definitions/activity";
import { scheduleDbValue, scheduleIdFromDb } from "@/lib/agents/definitions/schedule";
import type { AgentDefinitionStore } from "@/lib/agents/definitions/store";
import { parseStrategyConfig } from "@/lib/agents/definitions/strategy";
import { templateDbValue, templateIdFromDb } from "@/lib/agents/definitions/templates";
import { RUN_STATUS_DB, type AgentActivityRecord, type AgentDefinitionRecord, type AgentRunRecord, type RunStatus } from "@/lib/agents/definitions/types";

type Row = Record<string, unknown>;

type DefinitionDelegate = {
  create(args: { data: Row }): Promise<Row>;
  updateMany(args: { where: { id: string; ownerId: string }; data: Row }): Promise<{ count: number }>;
  findFirst(args: { where: { id: string; ownerId: string } }): Promise<Row | null>;
  findMany(args: { where: { ownerId: string }; orderBy: { updatedAt: "desc" } }): Promise<Row[]>;
};

type RunDelegate = {
  create(args: { data: Row }): Promise<Row>;
  findMany(args: { where: { agentId: string }; orderBy: { startedAt: "desc" } }): Promise<Row[]>;
};

type ActivityDelegate = {
  create(args: { data: Row }): Promise<Row>;
  findMany(args: { where: { agentId: string }; orderBy: { createdAt: "desc" } }): Promise<Row[]>;
};

export type AgentDefinitionPrisma = {
  agentDefinition: DefinitionDelegate;
  agentRun: RunDelegate;
  agentActivity: ActivityDelegate;
};

const RUN_FROM_DB: Record<string, RunStatus> = {
  REQUESTED: "requested",
  QUEUED: "requested",
  RUNNING: "running",
  COMPLETED: "completed",
  FAILED: "failed",
  CANCELLED: "failed",
};

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  throw new Error("Agent record is missing a timestamp.");
}

function isoOrNull(value: unknown): string | null {
  if (value == null) return null;
  return iso(value);
}

function metadataOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function definitionFromRow(row: Row): AgentDefinitionRecord {
  const template = templateIdFromDb(String(row.template));
  const schedulePreset = scheduleIdFromDb(String(row.schedulePreset));
  const strategy = parseStrategyConfig(row.strategyConfig);
  if (!template || !schedulePreset || !strategy.ok) throw new Error("Stored agent configuration is invalid.");
  return {
    id: String(row.id),
    ownerId: String(row.ownerId),
    ownerWallet: row.ownerWallet == null ? null : String(row.ownerWallet),
    name: String(row.name),
    template,
    instructions: String(row.instructions),
    strategyConfig: strategy.value,
    schedulePreset,
    enabled: Boolean(row.enabled),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    lastRunAt: isoOrNull(row.lastRunAt),
    nextRunAt: isoOrNull(row.nextRunAt),
  };
}

function definitionData(row: AgentDefinitionRecord) {
  return {
    id: row.id,
    ownerId: row.ownerId,
    ownerWallet: row.ownerWallet,
    name: row.name,
    template: templateDbValue(row.template),
    instructions: row.instructions,
    strategyConfig: row.strategyConfig as unknown as Prisma.InputJsonValue,
    schedulePreset: scheduleDbValue(row.schedulePreset),
    enabled: row.enabled,
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
    lastRunAt: row.lastRunAt ? new Date(row.lastRunAt) : null,
    nextRunAt: row.nextRunAt ? new Date(row.nextRunAt) : null,
  };
}

function runFromRow(row: Row): AgentRunRecord {
  const status = RUN_FROM_DB[String(row.status)];
  if (!status) throw new Error("Stored agent run is invalid.");
  return {
    id: String(row.id),
    agentId: String(row.agentId),
    startedAt: iso(row.startedAt),
    completedAt: isoOrNull(row.completedAt),
    status,
    scannedAssets: Number(row.scannedAssets),
    scannedPools: Number(row.scannedPools),
    scannedWallets: Number(row.scannedWallets),
    signalsGenerated: Number(row.signalsGenerated),
    suggestionsCreated: Number(row.suggestionsCreated),
    errorSummary: row.errorSummary == null ? null : String(row.errorSummary),
    metadata: metadataOf(row.metadata),
  };
}

function activityFromRow(row: Row): AgentActivityRecord {
  const kind = String(row.kind);
  if (!isActivityKind(kind)) throw new Error("Stored agent activity is invalid.");
  return {
    id: String(row.id),
    agentId: String(row.agentId),
    kind,
    createdAt: iso(row.createdAt),
    metadata: metadataOf(row.metadata),
  };
}

export function createPrismaAgentDefinitionStore(injected?: AgentDefinitionPrisma): AgentDefinitionStore {
  const db = injected ?? agentsDatabase() as unknown as AgentDefinitionPrisma;
  return {
    async insertDefinition(row) {
      if (!injected) return withAgentsTransaction(async (tx) => {
        await lockAgentOwner(tx, row.ownerId);
        if (row.enabled) await checkActiveLimit(tx, row.ownerId);
        await tx.agentDefinition.create({ data: definitionData(row) });
      });
      await db.agentDefinition.create({ data: definitionData(row) });
    },
    async updateDefinition(row) {
      if (!injected) return withAgentsTransaction(async (tx) => {
        await lockAgentOwner(tx, row.ownerId);
        if (row.enabled) await checkActiveLimit(tx, row.ownerId, row.id);
        const { id, ownerId, createdAt, lastRunAt, ...data } = definitionData(row);
        void id; void ownerId; void createdAt; void lastRunAt;
        const result = await tx.agentDefinition.updateMany({ where: { id: row.id, ownerId: row.ownerId }, data });
        if (result.count !== 1) throw new Error("Agent not found.");
        if (!row.enabled) await tx.agentRun.updateMany({ where: { agentId: row.id, status: "QUEUED" }, data: { status: "CANCELLED", nextAttemptAt: null, endedAt: new Date() } });
      });
      const updated = await db.agentDefinition.updateMany({
        where: { id: row.id, ownerId: row.ownerId },
        data: {
          name: row.name,
          ownerWallet: row.ownerWallet,
          template: templateDbValue(row.template),
          instructions: row.instructions,
          strategyConfig: row.strategyConfig,
          schedulePreset: scheduleDbValue(row.schedulePreset),
          enabled: row.enabled,
          updatedAt: new Date(row.updatedAt),
          lastRunAt: row.lastRunAt ? new Date(row.lastRunAt) : null,
          nextRunAt: row.nextRunAt ? new Date(row.nextRunAt) : null,
        },
      });
      if (updated.count !== 1) throw new Error("Agent not found.");
    },
    async getDefinition(ownerId, id) {
      const row = await db.agentDefinition.findFirst({ where: { id, ownerId } });
      return row ? definitionFromRow(row) : null;
    },
    async listDefinitions(ownerId) {
      const rows = await db.agentDefinition.findMany({ where: { ownerId }, orderBy: { updatedAt: "desc" } });
      return rows.map(definitionFromRow);
    },
    async insertRun(row) {
      await db.agentRun.create({
        data: {
          id: row.id,
          agentId: row.agentId,
          startedAt: new Date(row.startedAt),
          completedAt: row.completedAt ? new Date(row.completedAt) : null,
          status: RUN_STATUS_DB[row.status],
          scannedAssets: row.scannedAssets,
          scannedPools: row.scannedPools,
          scannedWallets: row.scannedWallets,
          signalsGenerated: row.signalsGenerated,
          suggestionsCreated: row.suggestionsCreated,
          errorSummary: row.errorSummary,
          metadata: row.metadata,
        },
      });
    },
    async listRuns(agentId) {
      const rows = await db.agentRun.findMany({ where: { agentId }, orderBy: { startedAt: "desc" } });
      return rows.map(runFromRow);
    },
    async insertActivity(row) {
      await db.agentActivity.create({
        data: {
          id: row.id,
          agentId: row.agentId,
          kind: row.kind,
          createdAt: new Date(row.createdAt),
          metadata: row.metadata,
        },
      });
    },
    async listActivity(agentId) {
      const rows = await db.agentActivity.findMany({ where: { agentId }, orderBy: { createdAt: "desc" } });
      return rows.map(activityFromRow);
    },
  };
}
