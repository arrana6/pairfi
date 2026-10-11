import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";

const globalForAgents = globalThis as unknown as { agentsPrisma?: PrismaClient };

const REFUSED_DATABASES = new Set(["/pairfi_native_46630", "/pairfi_discovery"]);

/** Agents application storage. Never falls back to native, discovery, or DATABASE_URL. */
export function agentsDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL === "1") {
    throw new Error("Hosted Preview cannot open AGENTS_DATABASE_URL. Agents data stays on the agents API.");
  }
  const url = env.AGENTS_DATABASE_URL?.trim();
  if (!url) throw new Error("AGENTS_DATABASE_URL is not configured.");
  const parsed = new URL(url);
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error("AGENTS_DATABASE_URL must be a PostgreSQL URL.");
  }
  const name = decodeURIComponent(parsed.pathname);
  if (REFUSED_DATABASES.has(name)) {
    throw new Error("Agents database must be separate from native and discovery storage.");
  }
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost" && env.AGENTS_DATABASE_ALLOW_REMOTE !== "1") {
    throw new Error("Agents database must use the localhost Oracle endpoint.");
  }
  return url;
}

export function agentsDatabaseName(env: Record<string, string | undefined> = process.env): string {
  return decodeURIComponent(new URL(agentsDatabaseUrl(env)).pathname).replace(/^\//, "");
}

export type AgentsDatabase = Pick<
  PrismaClient,
  | "agentSuggestion"
  | "agentPairProposal"
  | "agentDefinition"
  | "agentRun"
  | "agentSignal"
  | "agentActivity"
  | "assetObservation"
  | "poolObservation"
  | "agentOwnerRuntime"
  | "agentNotification"
  | "agentNotificationPreference"
  | "agentEmailDelivery"
>;

let testDatabase: AgentsDatabase | null = null;

/** Test-only seam. Production refuses the override. */
export function setAgentsDatabaseForTests(database: AgentsDatabase | null) {
  if (process.env.NODE_ENV === "production") throw new Error("Agents database test override is refused in production.");
  testDatabase = database;
}

function createAgentsClient() {
  const connectionString = agentsDatabaseUrl();
  const adapter = new PrismaPg({
    connectionString,
    connectionTimeoutMillis: 1000,
    idleTimeoutMillis: 10_000,
    max: 2,
    options: "-c statement_timeout=3500 -c application_name=pairfi_agents",
  });
  return new PrismaClient({ adapter });
}

function expose(client: AgentsDatabase): AgentsDatabase {
  return {
    agentSuggestion: client.agentSuggestion,
    agentPairProposal: client.agentPairProposal,
    agentDefinition: client.agentDefinition,
    agentRun: client.agentRun,
    agentSignal: client.agentSignal,
    agentActivity: client.agentActivity,
    assetObservation: client.assetObservation,
    poolObservation: client.poolObservation,
    agentOwnerRuntime: client.agentOwnerRuntime,
    agentNotification: client.agentNotification,
    agentNotificationPreference: client.agentNotificationPreference,
    agentEmailDelivery: client.agentEmailDelivery,
  };
}

/** Only Agents application tables are exposed. Pair, Asset, Trade, and discovery models are not reachable here. */
export function agentsDatabase(): AgentsDatabase {
  if (testDatabase) return testDatabase;
  const client = (globalForAgents.agentsPrisma ??= createAgentsClient());
  return expose(client);
}

/** Serializes strategy claims on one agent definition row. The callback still only sees agent tables. */
export async function withAgentsTransaction<T>(fn: (db: AgentsDatabase) => Promise<T>): Promise<T> {
  if (testDatabase) return fn(testDatabase);
  const client = (globalForAgents.agentsPrisma ??= createAgentsClient());
  return client.$transaction((tx) => fn(expose(tx as unknown as AgentsDatabase)));
}
