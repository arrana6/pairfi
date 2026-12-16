/**
 * One bounded PostgreSQL transaction for a disposable loopback probe database.
 * Does not import the Discovery writer, its lock, or its fence.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "@/lib/generated/prisma/client";
import { PROBE_DATABASE_ENV, assertProbeDatabaseUrl } from "./database-url";

const CONNECT_TIMEOUT_MS = 2_000;
const STATEMENT_TIMEOUT_MS = 1_500;
const OVERALL_TIMEOUT_MS = 5_000;

/** Plain host() results, plus the exact inet text PostgreSQL adds for one host. No other prefix is loopback. */
const LOOPBACK_SERVER_ADDRESSES = new Set(["127.0.0.1", "127.0.0.1/32", "::1", "::1/128"]);

export function assertLoopbackServerAddress(address: string | null): void {
  if (address == null) return;
  if (!LOOPBACK_SERVER_ADDRESSES.has(address)) {
    throw new Error(`Probe connected to ${address}. Refusing a non-loopback server address.`);
  }
}

class ProbeRolledBack extends Error {
  constructor() {
    super("probe transaction rolled back");
    this.name = "ProbeRolledBack";
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Probe exceeded the ${ms}ms overall timeout.`)), ms);
    timer.unref();
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function assertDisposableSession(prisma: PrismaClient, database: string, user: string): Promise<void> {
  const identity = await prisma.$queryRaw<Array<{ database: string; user: string; address: string | null }>>`
    SELECT current_database() AS database, current_user AS user, host(inet_server_addr()) AS address
  `;
  const row = identity[0];
  if (row?.database !== database || row.user !== user) {
    throw new Error("Probe session identity does not match the disposable URL. Refusing to write.");
  }
  assertLoopbackServerAddress(row?.address ?? null);
  const role = await prisma.$queryRaw<Array<{
    rolsuper: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
    rolreplication: boolean;
  }>>`
    SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication
    FROM pg_roles
    WHERE rolname = current_user
  `;
  const privileges = role[0];
  if (!privileges || privileges.rolsuper || privileges.rolcreatedb || privileges.rolcreaterole || privileges.rolreplication) {
    throw new Error("Probe role is privileged. Refusing to write.");
  }
  const memberships = await prisma.$queryRaw<Array<{ rolname: string }>>`
    SELECT granted.rolname
    FROM pg_auth_members member
    JOIN pg_roles granted ON granted.oid = member.roleid
    JOIN pg_roles subject ON subject.oid = member.member
    WHERE subject.rolname = current_user
  `;
  if (memberships.some((entry) => entry.rolname === "discovery_writer" || entry.rolname === "discovery_reader" || entry.rolname === "discovery_migrator")) {
    throw new Error("Probe role is a member of a production Discovery role. Refusing to write.");
  }
}

async function exerciseTransaction(prisma: PrismaClient): Promise<void> {
  const marker = `probe-${Date.now().toString(36)}`;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true)`;
      await tx.$executeRaw`CREATE SCHEMA dexomo_probe`;
      await tx.$executeRaw`CREATE TABLE dexomo_probe.dexomo_probe_ping (id integer PRIMARY KEY, note text NOT NULL)`;
      await tx.$executeRaw`INSERT INTO dexomo_probe.dexomo_probe_ping (id, note) VALUES (1, ${marker})`;
      const selected = await tx.$queryRaw<Array<{ note: string }>>`
        SELECT note FROM dexomo_probe.dexomo_probe_ping WHERE id = 1
      `;
      if (selected.length !== 1 || selected[0]?.note !== marker) {
        throw new Error("Probe insert was not visible inside its transaction.");
      }
      throw new ProbeRolledBack();
    }, { maxWait: 1_000, timeout: STATEMENT_TIMEOUT_MS });
  } catch (error) {
    if (!(error instanceof ProbeRolledBack)) throw error;
  }
  const leftover = await prisma.$queryRaw<Array<{ relation: string | null; namespace: string | null }>>`
    SELECT to_regclass('dexomo_probe.dexomo_probe_ping')::text AS relation,
           to_regnamespace('dexomo_probe')::text AS namespace
  `;
  if (leftover[0]?.relation != null || leftover[0]?.namespace != null) {
    throw new Error("Probe rollback failed. Refusing to leave disposable objects behind.");
  }
}

export async function runProbe(
  env: Record<string, string | undefined> = process.env,
  createPool: (config: pg.PoolConfig) => pg.Pool = (config) => new pg.Pool(config),
): Promise<void> {
  const target = assertProbeDatabaseUrl(env[PROBE_DATABASE_ENV], env);
  const pool = createPool({
    connectionString: target.connectionString,
    max: 1,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    idleTimeoutMillis: 1_000,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    query_timeout: STATEMENT_TIMEOUT_MS,
    application_name: "dexomo-runtime-probe",
    options: "-c statement_timeout=1500 -c lock_timeout=500 -c idle_in_transaction_session_timeout=2000 -c application_name=dexomo-runtime-probe",
  });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    await withTimeout((async () => {
      await assertDisposableSession(prisma, target.database, target.user);
      await exerciseTransaction(prisma);
    })(), OVERALL_TIMEOUT_MS);
    console.log(`probe ok database=${target.database} user=${target.user} rolledBack=true`);
  } finally {
    await prisma.$disconnect().catch(() => undefined);
    await pool.end().catch(() => undefined);
  }
}
