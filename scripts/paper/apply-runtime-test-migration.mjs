import { readFileSync } from "node:fs";
import pg from "pg";

const ALLOWED = new Set(["pairfi_agents_runtime_test"]);
const REFUSED = new Set(["pairfi_agents", "pairfi_discovery", "pairfi_native_46630", "pairfi_evidence_dev", "pairfi", "postgres"]);

/**
 * Shared prisma/migrations is one history applied by scripts/hosted-migrate.mjs
 * through DATABASE_URL. This script never calls prisma migrate and never reads
 * DATABASE_URL, DISCOVERY_DATABASE_URL, or INTELLIGENCE_DATABASE_URL.
 */
const url = process.argv[2] || process.env.PAPER_TEST_DATABASE_URL;
if (!url) {
  console.error("Pass a postgres URL whose database name is pairfi_agents_runtime_test.");
  process.exit(1);
}
const name = decodeURIComponent(new URL(url).pathname).replace(/^\/+/, "");
if (REFUSED.has(name) || !ALLOWED.has(name)) {
  console.error(`paper migration refused for database ${name || "(empty)"}`);
  process.exit(2);
}
const sql = readFileSync(new URL("../../prisma/agents/paper_trading_runtime_test.sql", import.meta.url), "utf8");
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const current = await client.query("SELECT current_database() AS name");
  if (current.rows[0].name !== name || !ALLOWED.has(current.rows[0].name)) {
    throw new Error(`connected database ${current.rows[0].name} is not the approved test database`);
  }
  await client.query(sql);
  const tables = await client.query("SELECT tablename FROM pg_tables WHERE tablename LIKE 'Paper%' ORDER BY 1");
  console.log(`applied on ${current.rows[0].name}: ${tables.rows.map((row) => row.tablename).join(", ")}`);
} finally {
  await client.end();
}
