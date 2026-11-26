import pg from "pg";
import { intelligenceDatabaseUrl } from "../evidence/database";
import type { SqlExecutor } from "../evidence/store";

const pools = new Map<string, pg.Pool>();

function poolFor(url: string): pg.Pool {
  const existing = pools.get(url);
  if (existing) return existing;
  const pool = new pg.Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 1_000,
    statement_timeout: 3_500,
    application_name: "pairfi_monitoring_worker",
  });
  pools.set(url, pool);
  return pool;
}

export function createMonitoringSqlExecutor(env: Record<string, string | undefined> = process.env): SqlExecutor {
  const url = intelligenceDatabaseUrl(env);
  const pool = poolFor(url);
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
