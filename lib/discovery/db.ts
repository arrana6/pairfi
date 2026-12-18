import { PrismaPg } from "@prisma/adapter-pg";
import type { Pool } from "pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { hostedPublicWebRuntime } from "@/lib/server/hosted-environment";

const globalForDiscovery = globalThis as unknown as { discoveryPrisma?: PrismaClient };

const REQUIRED_DATABASE = "pairfi_discovery";
/**
 * Colima development catalog. Not a name allowlist: accepted only with
 * PAIRFI_LOCAL_DISCOVERY_CATALOG=pairfi on 127.0.0.1:5432, outside production.
 */
const LOCAL_CATALOG_DATABASE = "pairfi";
const LOCAL_CATALOG_OPT_IN = "PAIRFI_LOCAL_DISCOVERY_CATALOG";
const LOCAL_CATALOG_PORT = "5432";

function sameDatabaseUrl(url: string, other: string | undefined): boolean {
  const value = other?.trim();
  return Boolean(value) && url === value;
}

/** Null when the local Colima exception applies. Otherwise the refusal reason. */
function localCatalogRefusal(env: Record<string, string | undefined>, parsed: URL): string | null {
  if (env[LOCAL_CATALOG_OPT_IN] !== LOCAL_CATALOG_DATABASE) {
    return `set ${LOCAL_CATALOG_OPT_IN}=${LOCAL_CATALOG_DATABASE} for the local development catalog`;
  }
  if (parsed.hostname !== "127.0.0.1") {
    return `local catalog requires a verified loopback host 127.0.0.1. Refusing ${parsed.hostname || "an empty host"}`;
  }
  if (parsed.port !== LOCAL_CATALOG_PORT) {
    return `local catalog requires port ${LOCAL_CATALOG_PORT}. Refusing ${parsed.port || "an empty port"}`;
  }
  if (env.NODE_ENV === "production" || hostedPublicWebRuntime(env)) {
    return "local catalog is refused in production and hosted runtimes";
  }
  return null;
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
  if (name === LOCAL_CATALOG_DATABASE) {
    const refusal = localCatalogRefusal(env, parsed);
    if (refusal) {
      throw new Error(`Discovery database must be ${REQUIRED_DATABASE}. Refusing ${name}: ${refusal}.`);
    }
    return url;
  }
  if (name !== REQUIRED_DATABASE) {
    throw new Error(`Discovery database must be ${REQUIRED_DATABASE}. Refusing ${name || "an empty database name"}.`);
  }
  return url;
}

let testDatabase: PrismaClient | null = null;
let writerDatabase: PrismaClient | null = null;

/** Binds authoritative commits to the backend that holds the writer lock. */
export async function bindDiscoveryWriterPool(pool: Pool): Promise<void> {
  await releaseDiscoveryWriterPrisma();
  writerDatabase = new PrismaClient({ adapter: new PrismaPg(pool) });
}

export async function releaseDiscoveryWriterPrisma(): Promise<void> {
  const current = writerDatabase;
  writerDatabase = null;
  if (current) await current.$disconnect().catch(() => undefined);
}

/** Fixture scripts only. The production indexer refuses the override and opens pairfi_discovery. */
export function discoveryTestDatabaseIsOverridden(): boolean {
  return testDatabase != null;
}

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
    connectionTimeoutMillis: 4000,
    idleTimeoutMillis: 10_000,
    max: 4,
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
  if (writerDatabase) return writerDatabase;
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
