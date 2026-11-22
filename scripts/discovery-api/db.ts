import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { readFileSync } from "node:fs";
import type { Prisma } from "@/lib/generated/prisma/client";

if (process.env.VERCEL === "1") {
  throw new Error("Hosted Preview cannot open DISCOVERY_DATABASE_URL. Discovery data stays on the discovery API.");
}

const config = JSON.parse(readFileSync(process.env.PAIRFI_API_DB_CONFIG ?? "/root/.config/pairfi/postgres.json", "utf8"));
export const pool = new Pool({
  host: "127.0.0.1", port: 5432, user: config.user, password: config.password,
  database: config.database, max: 1, idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 1500,
  options: "-c default_transaction_read_only=on -c statement_timeout=3500 -c work_mem=1MB -c max_parallel_workers_per_gather=0 -c timezone=UTC",
});
pool.on("error", () => console.error("discovery_database_connection_error"));
export async function rows<T extends QueryResultRow>(db: PoolClient, text: string, values: unknown[] = []): Promise<T[]> {
  const start = performance.now();
  let result;
  try { result = await db.query<T>(text, values); }
  catch (error) {
    if(process.env.PAIRFI_API_EXPLAIN === "1") {
      const plan=await db.query("EXPLAIN (FORMAT TEXT) "+text,values);
      console.log(JSON.stringify({timeoutPlan:plan.rows}));
    }
    throw error;
  }
  const ms = Math.round(performance.now() - start);
  if (process.env.PAIRFI_API_PROFILE === "1") console.log(JSON.stringify({sqlMs: ms, rows: result.rowCount, rssMiB: process.memoryUsage().rss / 1048576}));
  if (ms > 800 && process.env.PAIRFI_API_EXPLAIN === "1") {
    const plan = await db.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) " + text, values);
    console.log(JSON.stringify({slowPlan: plan.rows}));
  }
  return result.rows;
}
export const sqlRows = <T extends QueryResultRow>(db: PoolClient, sql: Prisma.Sql) => rows<T>(db, sql.text, sql.values);
