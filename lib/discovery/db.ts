import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/lib/generated/prisma/client";

const globalForDiscovery = globalThis as unknown as { discoveryPrisma?: PrismaClient };

const REQUIRED_DATABASE = "pairfi_discovery";

function sameDatabaseUrl(url: string, other: string | undefined): boolean {
  const value = other?.trim();
  return Boolean(value) && url === value;
}

/**
 * Discovery catalog storage. Reads DISCOVERY_DATABASE_URL only.
 * A missing schema is a failed connection, never a reason to open the native database.
 */
export function discoveryDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL === "1") {
    throw new Error("Hosted Preview cannot open DISCOVERY_DATABASE_URL. Discovery data stays on the discovery API.");
  }
  const url = env.DISCOVERY_DATABASE_URL?.trim();
  if (!url) throw new Error("DISCOVERY_DATABASE_URL is not configured.");
  if (sameDatabaseUrl(url, env.DATABASE_URL)) {
    throw new Error("Discovery database must be separate from DATABASE_URL.");
  }
  if (sameDatabaseUrl(url, env.AGENTS_DATABASE_URL)) {
    throw new Error("Discovery database must be separate from AGENTS_DATABASE_URL.");
  }
  if (sameDatabaseUrl(url, env.PAIRFI_NATIVE_DATABASE_URL)) {
    throw new Error("Discovery database must be separate from native storage.");
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("DISCOVERY_DATABASE_URL must be a PostgreSQL URL.");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error("DISCOVERY_DATABASE_URL must be a PostgreSQL URL.");
  }
  const name = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
  if (name !== REQUIRED_DATABASE) {
    throw new Error(`Discovery database must be ${REQUIRED_DATABASE}. Refusing ${name || "an empty database name"}.`);
  }
  return url;
}

let testDatabase: PrismaClient | null = null;

/** Fixture scripts only. The production indexer refuses the override and opens pairfi_discovery. */
export function setDiscoveryDatabaseForTests(database: PrismaClient | null) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Discovery database test override is refused in production.");
  }
  testDatabase = database;
}

function createClient() {
  const connectionString = discoveryDatabaseUrl();
  const adapter = new PrismaPg({
    connectionString,
    connectionTimeoutMillis: 1000,
    idleTimeoutMillis: 10_000,
    max: 2,
    options: "-c statement_timeout=3500 -c application_name=pairfi_discovery",
  });
  return new PrismaClient({ adapter });
}

let client: PrismaClient | undefined;

function database() {
  // Hosted Preview must throw before Prisma, pg, or a socket.
  if (process.env.VERCEL === "1") {
    throw new Error("Hosted Preview cannot open DISCOVERY_DATABASE_URL. Discovery data stays on the discovery API.");
  }
  if (testDatabase) return testDatabase;
  client ??= globalForDiscovery.discoveryPrisma ?? createClient();
  if (process.env.NODE_ENV !== "production") globalForDiscovery.discoveryPrisma = client;
  return client;
}

export const prisma = new Proxy({} as PrismaClient, {
  get(_target, key) {
    const current = database();
    const value = Reflect.get(current, key);
    return typeof value === "function" ? value.bind(current) : value;
  },
});
