/**
 * Offline checks for the disposable PostgreSQL runtime probe.
 * Unsafe URLs are rejected before a pool or a socket is created.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { assertProbeDatabaseUrl } from "./discovery-probe/database-url";
import { assertLoopbackServerAddress, runProbe } from "./discovery-probe/run";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const safe = "postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/dexomo_probe_arm64";

function read(relative: string): string {
  return readFileSync(path.join(root, relative), "utf8");
}

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function rejects(url: string | undefined, pattern: RegExp, env: Record<string, string | undefined> = {}): void {
  assert.throws(() => assertProbeDatabaseUrl(url, env), pattern);
}

async function rejectsBeforePool(url: string | undefined, pattern: RegExp, env: Record<string, string | undefined> = {}): Promise<void> {
  let pools = 0;
  const probeEnv = { ...env };
  if (url === undefined) delete probeEnv.DEXOMO_PROBE_DATABASE_URL;
  else probeEnv.DEXOMO_PROBE_DATABASE_URL = url;
  await assert.rejects(
    () => runProbe(probeEnv, () => {
      pools += 1;
      throw new Error("pool created");
    }),
    pattern,
  );
  assert.equal(pools, 0);
}

async function main() {
  const runtimeSource = [
    read("scripts/discovery-probe/main.ts"),
    read("scripts/discovery-probe/run.ts"),
    read("scripts/discovery-probe/database-url.ts"),
  ].join("\n");
  assert.doesNotMatch(runtimeSource, /from ["'][^"']*(?:indexer\/discovery\/index|writer-startup|writer-fence|writer-lock|sql-runtime)/);
  assert.doesNotMatch(read("scripts/discovery-probe/build.mjs"), /spawn(?:Sync)?\(\s*["'](?!git["'])/);
  assert.match(read("scripts/discovery-probe/run.ts"), /\$disconnect/);
  assert.match(read("scripts/discovery-probe/run.ts"), /pool\.end/);
  assert.match(read("scripts/discovery-probe/run.ts"), /statement_timeout/);
  assert.match(read("scripts/discovery-probe/run.ts"), /Probe exceeded the/);
  const runSource = read("scripts/discovery-probe/run.ts");
  const runBody = runSource.slice(runSource.indexOf("export async function runProbe"));
  assert.ok(runBody.indexOf("assertProbeDatabaseUrl") < runBody.indexOf("createPool("));
  assert.match(runSource, /ProbeRolledBack/);
  assert.match(runSource, /\$transaction/);
  assert.match(runSource, /host\(inet_server_addr\(\)\)/);
  assert.doesNotMatch(runSource, /inet_server_addr\(\)::text/);
  for (const address of ["127.0.0.1", "127.0.0.1/32", "::1", "::1/128", null]) {
    assert.doesNotThrow(() => assertLoopbackServerAddress(address));
  }
  for (const address of ["10.0.0.1", "10.0.0.1/32", "127.0.0.1/8", "127.0.0.2", "::1/64", "::ffff:127.0.0.1", "0.0.0.0", ""]) {
    assert.throws(() => assertLoopbackServerAddress(address), /non-loopback/);
  }
  assert.doesNotMatch(read("scripts/discovery-probe/run.ts"), /DiscoveredAsset|CanonicalBlock|discovery_writer_fence|pairfi_discovery/);
  assert.equal(read("lib/discovery/writer-fence.ts").includes("export const WRITER_FENCING_MIGRATION_APPLIED = false;"), true);
  assert.equal(read("lib/discovery/writer-controls.ts").includes("export const LIVE_PRODUCTION_ACTIVATION_APPROVED = false;"), true);
  assert.equal(read("lib/discovery/canonical-store.ts").includes("export const CANONICAL_HISTORY_PRUNE_ENABLED: boolean = false;"), true);

  rejects(undefined, /missing/);
  rejects("", /missing/);
  rejects("not a url", /malformed/);
  rejects("http://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/dexomo_probe_arm64", /PostgreSQL URL/);
  rejects("postgresql://127.0.0.1:5432/dexomo_probe_arm64", /missing credentials/);
  rejects("postgresql://dexomo_probe_role@127.0.0.1:5432/dexomo_probe_arm64", /missing credentials/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/pairfi_discovery", /pairfi_discovery/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@db.example:5432/dexomo_probe_arm64", /db\.example/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@10.1.2.3:5432/dexomo_probe_arm64", /10\.1\.2\.3/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@0.0.0.0:5432/dexomo_probe_arm64", /0\.0\.0\.0/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@localhost:5432/dexomo_probe_arm64", /explicit loopback TCP/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1/dexomo_probe_arm64", /omitted port/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5433/dexomo_probe_arm64", /port 5433/);
  rejects(`${safe}?sslmode=require`, /query parameters/);
  rejects(`${safe}?host=example.com`, /query parameters/);
  rejects(`${safe}?hostaddr=8.8.8.8`, /query parameters/);
  rejects(`${safe}?service=prod`, /query parameters/);
  rejects(`${safe}#fragment`, /fragment/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@127%2e0.0.1:5432/dexomo_probe_arm64", /encoded database host/);
  rejects("postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/dexomo_probe_%2Fpairfi_discovery", /encoded database name or separator/);
  rejects("postgresql://discovery_writer:probe-only-secret@127.0.0.1:5432/dexomo_probe_arm64", /dedicated dexomo_probe_ role/);
  rejects("postgresql://discovery_reader:probe-only-secret@127.0.0.1:5432/dexomo_probe_arm64", /dedicated dexomo_probe_ role/);
  rejects("postgresql://discovery_migrator:probe-only-secret@127.0.0.1:5432/dexomo_probe_arm64", /dedicated dexomo_probe_ role/);
  rejects(safe, /production database credentials/, {
    DISCOVERY_DATABASE_URL: "postgresql://discovery_writer:probe-only-secret@127.0.0.1:5432/pairfi_discovery",
  });
  rejects(
    "postgresql://discovery_writer:other-secret@127.0.0.1:5432/dexomo_probe_arm64",
    /dedicated dexomo_probe_ role/,
    { DATABASE_URL: "postgresql://discovery_writer:production-secret@127.0.0.1:5432/pairfi" },
  );

  const accepted = assertProbeDatabaseUrl(safe);
  assert.equal(accepted.database, "dexomo_probe_arm64");
  assert.equal(accepted.user, "dexomo_probe_role");
  assert.equal(accepted.host, "127.0.0.1");
  assert.equal(accepted.port, "5432");
  const ipv6 = assertProbeDatabaseUrl("postgresql://dexomo_probe_role:probe-only-secret@[::1]:5432/dexomo_probe_arm64");
  assert.equal(ipv6.host, "::1");
  assert.equal(ipv6.port, "5432");
  for (const url of [
    undefined,
    "postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/pairfi_discovery",
    "postgresql://dexomo_probe_role:probe-only-secret@13.235.216.0:5432/dexomo_probe_arm64",
    "postgresql://dexomo_probe_role@127.0.0.1:5432/dexomo_probe_arm64",
    "not-a-url",
    `${safe}?sslmode=disable`,
    `${safe}?hostaddr=1.1.1.1`,
    `${safe}#note`,
    "postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/dexomo_probe_%2Fother",
  ]) {
    await rejectsBeforePool(url, /Refusing|missing|malformed|pairfi_discovery/);
  }
  let acceptedPools = 0;
  await assert.rejects(
    () => runProbe({ DEXOMO_PROBE_DATABASE_URL: safe }, () => {
      acceptedPools += 1;
      throw new Error("pool created");
    }),
    /pool created/,
  );
  assert.equal(acceptedPools, 1);

  const porcelain = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
  assert.equal(porcelain.status, 0, porcelain.stderr);
  const dirty = porcelain.stdout.trim().length > 0;
  const buildArgs = [path.join(root, "scripts/discovery-probe/build.mjs")];
  const release = spawnSync(process.execPath, buildArgs, { cwd: root, encoding: "utf8", timeout: 60_000 });
  let built = release;
  if (dirty) {
    assert.notEqual(release.status, 0);
    assert.match(release.stderr, /dirty working tree/);
    built = spawnSync(process.execPath, [...buildArgs, "--development"], { cwd: root, encoding: "utf8", timeout: 60_000 });
  }
  assert.equal(built.status, 0, built.stderr);
  const artifactDir = built.stdout.trim().split("\n")[0] ?? "";
  assert.ok(artifactDir.includes(`${path.sep}.local${path.sep}discovery-probe${path.sep}`));
  const names = readdirSync(artifactDir);
  assert.equal(names.some((name) => name.includes(".env") || name.endsWith(".service")), false);
  const manifest = JSON.parse(readFileSync(path.join(artifactDir, "manifest.json"), "utf8")) as {
    gitCommit: string;
    development: boolean;
    release: boolean;
    writer: boolean;
    indexingEnabled: boolean;
    sqlRuntimeSubstitution: boolean;
    selfContained: boolean;
    target: { os: string; arch: string; node: string };
    build: { target: string; prisma: string; prismaAdapter: string; pg: string; commandsNotInvoked: string[] };
    files: Array<{ path: string; bytes: number; sha256: string }>;
    runtime: { externalDependencies: Array<{ name: string; required: boolean }> };
  };
  assert.equal(manifest.development, dirty);
  assert.equal(manifest.release, !dirty);
  assert.equal(manifest.writer, false);
  assert.equal(manifest.indexingEnabled, false);
  assert.equal(manifest.sqlRuntimeSubstitution, false);
  assert.equal(manifest.selfContained, true);
  assert.equal(manifest.target.os, "ubuntu-24.04");
  assert.equal(manifest.target.arch, "arm64");
  assert.equal(manifest.target.node, ">=22");
  assert.equal(manifest.build.target, "node22");
  assert.equal(manifest.build.prisma, "7.10.0");
  assert.equal(manifest.build.prismaAdapter, "7.10.0");
  assert.equal(manifest.build.pg, "8.23.0");
  assert.ok(manifest.build.commandsNotInvoked.includes("prisma migrate"));
  assert.ok(manifest.build.commandsNotInvoked.includes("next build"));
  const probePath = path.join(artifactDir, "probe.mjs");
  const probe = readFileSync(probePath);
  assert.equal(sha256(probe), manifest.files[0]?.sha256);
  assert.equal(probe.length, manifest.files[0]?.bytes);
  const probeText = probe.toString("utf8");
  assert.doesNotMatch(probeText, /sql-runtime|writer-startup|writer-fence/);
  assert.match(probeText, /dexomo_probe_/);
  const required = manifest.runtime.externalDependencies.filter((item) => item.required);
  assert.deepEqual(required.map((item) => item.name), ["node"]);

  const baseEnv = { PATH: process.env.PATH ?? "", HOME: artifactDir };
  const cases: Array<{ env: Record<string, string>; pattern: RegExp }> = [
    { env: {}, pattern: /DEXOMO_PROBE_DATABASE_URL is missing/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: "postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/pairfi_discovery" }, pattern: /pairfi_discovery/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: "postgresql://dexomo_probe_role:probe-only-secret@13.235.216.0:5432/dexomo_probe_arm64" }, pattern: /13\.235\.216\.0/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: "postgresql://dexomo_probe_role@127.0.0.1:5432/dexomo_probe_arm64" }, pattern: /missing credentials/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: "not-a-url" }, pattern: /malformed/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: `${safe}?sslmode=require&host=example.com` }, pattern: /query parameters/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: `${safe}#fragment` }, pattern: /fragment/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: "postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1/dexomo_probe_arm64" }, pattern: /omitted port/ },
    { env: { DEXOMO_PROBE_DATABASE_URL: "postgresql://dexomo_probe_role:probe-only-secret@127.0.0.1:5432/dexomo_probe_%2Fpairfi_discovery" }, pattern: /encoded database name or separator/ },
  ];
  for (const item of cases) {
    const ran = spawnSync(process.execPath, ["--import", pathToFileURL(path.join(root, "scripts/discovery-writer/deny-network.mjs")).href, probePath], {
      cwd: artifactDir,
      env: { ...baseEnv, ...item.env } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
      timeout: 20_000,
    });
    assert.equal(ran.status, 1, ran.stdout + ran.stderr);
    assert.match(`${ran.stdout}\n${ran.stderr}`, item.pattern);
    assert.doesNotMatch(`${ran.stdout}\n${ran.stderr}`, /network call refused|probe ok/);
  }
  console.log(`PASS runtime probe rejects unsafe databases before connecting (${manifest.files[0]?.bytes} bytes, ${manifest.files[0]?.sha256})`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
