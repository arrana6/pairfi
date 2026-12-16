/**
 * Read-only DiscoveryMetricCursor preflight.
 * Disposable PostgreSQL 16 on 127.0.0.1 only. It does not open pairfi_discovery.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";

import {
  ActivationRefused,
  METRIC_CURSOR_PREFLIGHT_STATEMENTS,
  classifyMetricCursorFailure,
} from "../lib/discovery/activation-readiness";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { verifyDisposableMetricCursor } from "../lib/discovery/writer-startup";

const port: number = 55442;
const database = "dexomo_probe_metric16";
const reader = "dexomo_probe_cursor_reader";
const denied = "dexomo_probe_cursor_denied";

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
}

function refusePackagingGate() {
  const build = "scripts/discovery-writer/build.mjs";
  const missing = spawnSync(process.execPath, [build, "--activation-candidate"], { encoding: "utf8" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /DEXOMO_ACTIVATION_CANDIDATE_PACKAGE=propose/);
  const active = spawnSync(process.execPath, [build, "--activation-candidate", "--enable"], {
    encoding: "utf8",
    env: { ...process.env, DEXOMO_ACTIVATION_CANDIDATE_PACKAGE: "propose" },
  });
  assert.notEqual(active.status, 0);
  assert.match(active.stderr, /cannot enable indexing/);
}

function offlineClassification() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  for (const statement of METRIC_CURSOR_PREFLIGHT_STATEMENTS) {
    assert.doesNotMatch(statement, /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT)\b/i);
  }
  assert.equal(classifyMetricCursorFailure(Object.assign(new Error("missing"), { code: "42P01" })).message.includes("absent"), true);
  assert.equal(classifyMetricCursorFailure(Object.assign(new Error("denied"), { code: "42501" })).message.includes("not readable"), true);
  assert.equal(classifyMetricCursorFailure(Object.assign(new Error("down"), { code: "ECONNREFUSED" })).message.includes("unavailable"), true);
}

async function prove(admin: Client) {
  const tablesBefore = await admin.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`);
  const countBefore = Number((await admin.query(`SELECT count(*)::int AS count FROM public."DiscoveryMetricCursor"`)).rows[0].count);
  const seen: string[] = [];
  const session = new Client({ connectionString: `postgresql://${reader}@127.0.0.1:${port}/${database}`, connectionTimeoutMillis: 4_000 });
  session.on("error", () => undefined);
  await session.connect();
  try {
    await verifyDisposableMetricCursor(async () => ({
      query: async (sql: string) => {
        seen.push(sql);
        if (/^\s*(insert|update|delete|create|alter|drop|truncate|grant|copy)\b/i.test(sql)) {
          throw new Error(`preflight issued a mutation: ${sql}`);
        }
        return session.query(sql);
      },
      end: async () => undefined,
    }));
    await assert.rejects(
      () => session.query(`INSERT INTO public."DiscoveryMetricCursor" (id, "lastBlock", through) VALUES ('write', 1, now())`),
      /read-only/,
    );
  } finally {
    await session.end().catch(() => undefined);
  }
  assert.deepEqual(seen, [...METRIC_CURSOR_PREFLIGHT_STATEMENTS]);
  const countAfter = Number((await admin.query(`SELECT count(*)::int AS count FROM public."DiscoveryMetricCursor"`)).rows[0].count);
  assert.equal(countAfter, countBefore);
  const tablesAfter = await admin.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`);
  assert.deepEqual(tablesAfter.rows, tablesBefore.rows);

  await admin.query(`DROP TABLE public."DiscoveryMetricCursor"`);
  const absent = new Client({ connectionString: `postgresql://${reader}@127.0.0.1:${port}/${database}` });
  absent.on("error", () => undefined);
  await absent.connect();
  try {
    await assert.rejects(
      () => verifyDisposableMetricCursor(async () => absent),
      (error: unknown) => error instanceof ActivationRefused && /absent/.test(error.message),
    );
  } finally {
    await absent.end().catch(() => undefined);
  }
  const stillAbsent = await admin.query(`SELECT to_regclass('public."DiscoveryMetricCursor"') AS relation`);
  assert.equal(stillAbsent.rows[0].relation, null);

  await admin.query(`
    CREATE TABLE public."DiscoveryMetricCursor" (
      id text PRIMARY KEY,
      "lastBlock" bigint NOT NULL,
      since timestamp(3),
      through timestamp(3) NOT NULL
    );
    INSERT INTO public."DiscoveryMetricCursor" (id, "lastBlock", through) VALUES ('4663:uniswap-v2', 4, '2026-01-01T00:00:00Z');
    REVOKE ALL ON TABLE public."DiscoveryMetricCursor" FROM PUBLIC;
    GRANT SELECT ON TABLE public."DiscoveryMetricCursor" TO ${reader};
  `);
  const blocked = new Client({ connectionString: `postgresql://${denied}@127.0.0.1:${port}/${database}` });
  blocked.on("error", () => undefined);
  await blocked.connect();
  try {
    await assert.rejects(
      () => verifyDisposableMetricCursor(async () => blocked),
      (error: unknown) => error instanceof ActivationRefused && /not readable/.test(error.message),
    );
  } finally {
    await blocked.end().catch(() => undefined);
  }
  assert.equal(Number((await admin.query(`SELECT count(*)::int AS count FROM public."DiscoveryMetricCursor"`)).rows[0].count), 1);

  await assert.rejects(
    () => verifyDisposableMetricCursor(async () => {
      const closed = new Client({
        connectionString: `postgresql://${reader}@127.0.0.1:55439/${database}`,
        connectionTimeoutMillis: 500,
      });
      await closed.connect();
      return closed;
    }),
    (error: unknown) => error instanceof ActivationRefused && /unavailable/.test(error.message),
  );
}

async function main() {
  if (port === 5432) throw new Error("refusing port 5432");
  offlineClassification();
  refusePackagingGate();
  const dir = mkdtempSync(join(tmpdir(), "dexomo-metric-cursor-"));
  const admin = new Client({ connectionString: `postgresql://postgres@127.0.0.1:${port}/${database}` });
  admin.on("error", () => undefined);
  try {
    run("initdb", ["-D", dir, "-U", "postgres", "--auth=trust", "--no-sync"]);
    run("pg_ctl", ["-D", dir, "-l", join(dir, "server.log"), "-w", "start", "-o", `-h 127.0.0.1 -p ${port} -k ${dir}`]);
    run("createdb", ["-h", "127.0.0.1", "-p", String(port), "-U", "postgres", database]);
    await admin.connect();
    const identity = await admin.query(`SELECT current_database() AS name, inet_server_port() AS port, current_setting('server_version_num') AS version`);
    assert.equal(identity.rows[0].name, database);
    assert.equal(Number(identity.rows[0].port), port);
    assert.ok(Number(identity.rows[0].version) >= 160000 && Number(identity.rows[0].version) < 170000);
    assert.notEqual(identity.rows[0].name, "pairfi_discovery");
    await admin.query(`
      CREATE ROLE ${reader} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      CREATE ROLE ${denied} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
      GRANT CONNECT ON DATABASE ${database} TO ${reader}, ${denied};
      GRANT USAGE ON SCHEMA public TO ${reader}, ${denied};
      CREATE TABLE public."DiscoveryMetricCursor" (
        id text PRIMARY KEY,
        "lastBlock" bigint NOT NULL,
        since timestamp(3),
        through timestamp(3) NOT NULL
      );
      INSERT INTO public."DiscoveryMetricCursor" (id, "lastBlock", through) VALUES ('4663:uniswap-v2', 4, '2026-01-01T00:00:00Z');
      REVOKE ALL ON TABLE public."DiscoveryMetricCursor" FROM PUBLIC;
      GRANT SELECT ON TABLE public."DiscoveryMetricCursor" TO ${reader};
    `);
    await prove(admin);
    console.log(`PASS metric cursor preflight on PostgreSQL ${identity.rows[0].version} ${database}:${port}`);
  } finally {
    await admin.end().catch(() => undefined);
    spawnSync("pg_ctl", ["-D", dir, "-m", "fast", "-w", "stop"], { encoding: "utf8" });
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
