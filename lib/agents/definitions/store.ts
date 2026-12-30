import type { AgentActivityRecord, AgentDefinitionRecord, AgentRunRecord } from "@/lib/agents/definitions/types";

export interface AgentDefinitionStore {
  insertDefinition(row: AgentDefinitionRecord): Promise<void>;
  updateDefinition(row: AgentDefinitionRecord): Promise<void>;
  getDefinition(ownerId: string, id: string): Promise<AgentDefinitionRecord | null>;
  listDefinitions(ownerId: string): Promise<AgentDefinitionRecord[]>;
  insertRun(row: AgentRunRecord): Promise<void>;
  listRuns(agentId: string): Promise<AgentRunRecord[]>;
  insertActivity(row: AgentActivityRecord): Promise<void>;
  listActivity(agentId: string): Promise<AgentActivityRecord[]>;
}

const GLOBAL_KEY = "__pairfiAgentDefinitionMemory";
let testOverride: AgentDefinitionStore | null = null;

function clone<T>(value: T): T {
  return structuredClone(value);
}

export function createMemoryAgentDefinitionStore(): AgentDefinitionStore {
  const definitions: AgentDefinitionRecord[] = [];
  const runs: AgentRunRecord[] = [];
  const activity: AgentActivityRecord[] = [];

  return {
    async insertDefinition(row) {
      if (definitions.some((item) => item.id === row.id)) throw new Error("Agent definition already exists.");
      definitions.push(clone(row));
    },
    async updateDefinition(row) {
      const index = definitions.findIndex((item) => item.id === row.id && item.ownerId === row.ownerId);
      if (index < 0) throw new Error("Agent not found.");
      definitions[index] = clone(row);
    },
    async getDefinition(ownerId, id) {
      const row = definitions.find((item) => item.id === id && item.ownerId === ownerId);
      return row ? clone(row) : null;
    },
    async listDefinitions(ownerId) {
      return definitions
        .filter((item) => item.ownerId === ownerId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((item) => clone(item));
    },
    async insertRun(row) {
      runs.push(clone(row));
    },
    async listRuns(agentId) {
      return runs
        .filter((item) => item.agentId === agentId)
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .map((item) => clone(item));
    },
    async insertActivity(row) {
      activity.push(clone(row));
    },
    async listActivity(agentId) {
      return activity
        .filter((item) => item.agentId === agentId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((item) => clone(item));
    },
  };
}

export function setAgentDefinitionStoreForTests(store: AgentDefinitionStore | null) {
  if (process.env.NODE_ENV === "production") throw new Error("Agent definition test store is refused in production.");
  testOverride = store;
}

export async function getAgentDefinitionStore(): Promise<AgentDefinitionStore> {
  if (testOverride) return testOverride;
  if (process.env.VERCEL === "1") {
    throw new Error("Hosted Preview agents storage is remote-only.");
  }
  if (process.env.AGENTS_DATABASE_URL?.trim()) {
    const loaded = await import("./prisma-store");
    return loaded.createPrismaAgentDefinitionStore();
  }
  if (process.env.NODE_ENV === "production") throw new Error("AGENTS_DATABASE_URL is required for persistent agents.");
  const globalStore = globalThis as typeof globalThis & { [GLOBAL_KEY]?: AgentDefinitionStore };
  globalStore[GLOBAL_KEY] ??= createMemoryAgentDefinitionStore();
  return globalStore[GLOBAL_KEY];
}
