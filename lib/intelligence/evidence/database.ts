import pg from "pg";
import { createSqlInvestigationStore, type InvestigationStore, type SqlExecutor } from "./store";

export const INTELLIGENCE_DATABASE_NAME = "pairfi_evidence_dev";
const REFUSED = new Set(["/pairfi_native_46630", "/pairfi_discovery", "/postgres"]);

export class InvestigationStorageUnavailable extends Error {
  readonly status = 503;
}

export function intelligenceDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL === "1") throw new InvestigationStorageUnavailable("Hosted Preview cannot open the investigation database.");
  const url = env.INTELLIGENCE_DATABASE_URL?.trim();
  if (!url) throw new InvestigationStorageUnavailable("INTELLIGENCE_DATABASE_URL is not configured.");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new InvestigationStorageUnavailable("INTELLIGENCE_DATABASE_URL is not a PostgreSQL URL.");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new InvestigationStorageUnavailable("INTELLIGENCE_DATABASE_URL is not a PostgreSQL URL.");
  }
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new InvestigationStorageUnavailable("Investigation storage must use a local database.");
  }
  const name = decodeURIComponent(parsed.pathname);
  if (REFUSED.has(name) || name !== `/${INTELLIGENCE_DATABASE_NAME}`) {
    throw new InvestigationStorageUnavailable("Investigation storage must use the isolated pairfi_evidence_dev database.");
  }
  return url;
}

const pools = new Map<string, pg.Pool>();

function poolFor(url: string): pg.Pool {
  const existing = pools.get(url);
  if (existing) return existing;
  const pool = new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 1_000, statement_timeout: 3_500, application_name: "pairfi_evidence" });
  pools.set(url, pool);
  return pool;
}

function executor(pool: pg.Pool): SqlExecutor {
  return {
    async query<T>(text: string, params: unknown[]) {
      const result = await pool.query(text, params);
      return result.rows as T[];
    },
    async execute(text: string, params: unknown[]) {
      await pool.query(text, params);
    },
    async transaction<T>(run: (tx: SqlExecutor) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx: SqlExecutor = {
          async query<R>(text: string, params: unknown[]) {
            const result = await client.query(text, params);
            return result.rows as R[];
          },
          async execute(text: string, params: unknown[]) {
            await client.query(text, params);
          },
        };
        const value = await run(tx);
        await client.query("COMMIT");
        return value;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export async function resolveInvestigationStore(env: Record<string, string | undefined> = process.env): Promise<InvestigationStore> {
  const url = intelligenceDatabaseUrl(env);
  const pool = poolFor(url);
  try {
    await pool.query("SELECT 1");
  } catch {
    throw new InvestigationStorageUnavailable("Investigation storage is unavailable.");
  }
  return createSqlInvestigationStore(executor(pool));
}

export function publicStorageError(error: unknown): string {
  if (error instanceof InvestigationStorageUnavailable && !/postgres(?:ql)?:\/\//i.test(error.message)) return error.message;
  return "Investigation storage is unavailable.";
}
