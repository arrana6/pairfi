/**
 * Agents database name. No Postgres server and no socket.
 * Canonical name pairfi_agents is accepted. Native, discovery, and other names are refused.
 * Three committed names stay accepted: agents server preview, runtime harness, AWS adapter.
 *
 * Run: node --import tsx scripts/validate-agents-database.ts
 */
import assert from "node:assert/strict";
import { agentsDatabaseUrl } from "@/lib/agents/db";

const canonical = "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_agents";

function main() {
  assert.equal(agentsDatabaseUrl({ AGENTS_DATABASE_URL: canonical }), canonical);
  for (const name of ["pairfi_agents_preview", "pairfi_agents_runtime_test", "pairfi_terminal_agents_preview"]) {
    const url = `postgresql://pairfi:secret@127.0.0.1:5432/${name}`;
    assert.equal(agentsDatabaseUrl({ AGENTS_DATABASE_URL: url }), url, name);
  }
  assert.throws(
    () => agentsDatabaseUrl({ VERCEL: "1", AGENTS_DATABASE_URL: canonical }),
    /Hosted Preview cannot open AGENTS_DATABASE_URL/,
  );
  assert.throws(() => agentsDatabaseUrl({}), /AGENTS_DATABASE_URL is not configured/);
  assert.throws(
    () => agentsDatabaseUrl({ AGENTS_DATABASE_URL: "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_discovery" }),
    /separate from native and discovery storage/,
  );
  assert.throws(
    () => agentsDatabaseUrl({ AGENTS_DATABASE_URL: "postgresql://pairfi:secret@127.0.0.1:5432/pairfi_native_46630" }),
    /separate from native and discovery storage/,
  );
  for (const name of ["postgres", "intelligence_test", "pairfi_discovery_storage", ""]) {
    const url = `postgresql://pairfi:secret@127.0.0.1:5432/${name}`;
    assert.throws(() => agentsDatabaseUrl({ AGENTS_DATABASE_URL: url }), /Agents database must be pairfi_agents/, name || "empty");
  }
  assert.throws(
    () => agentsDatabaseUrl({ AGENTS_DATABASE_URL: "postgresql://pairfi:secret@db.example:5432/pairfi_agents" }),
    /localhost/,
  );
  console.log("PASS agents database name pairfi_agents; no connection attempted");
}

main();
