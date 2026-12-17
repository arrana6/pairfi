/**
 * Offline packaging checks for the inert Discovery writer bundle.
 * No RPC, PostgreSQL, AWS, or other network service.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

function read(relative: string): string {
  return readFileSync(path.join(root, relative), "utf8");
}

function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function runWriter(writer: string, env: Record<string, string>) {
  return spawnSync(process.execPath, ["--import", pathToFileURL(path.join(root, "scripts/discovery-writer/deny-network.mjs")).href, writer], {
    cwd: path.dirname(writer),
    env: env as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: 20_000,
  });
}

function main() {
  const build = read("scripts/discovery-writer/build.mjs");
  assert.doesNotMatch(build, /sql-runtime\.ts/);
  assert.doesNotMatch(build, /spawn(?:Sync)?\(\s*["'](?!git["'])/);
  assert.match(build, /query_compiler_fast_bg\.postgresql\.wasm-base64/);
  assert.equal(read("lib/discovery/writer-fence.ts").includes("export const WRITER_FENCING_MIGRATION_APPLIED = false;"), true);
  assert.equal(read("lib/discovery/writer-controls.ts").includes("export const LIVE_PRODUCTION_ACTIVATION_APPROVED = false;"), true);
  assert.equal(read("lib/discovery/canonical-store.ts").includes("export const CANONICAL_HISTORY_PRUNE_ENABLED: boolean = false;"), true);
  const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
  assert.equal(pkg.scripts["discovery:writer:package"], "node scripts/discovery-writer/build.mjs");
  assert.equal(pkg.scripts["validate:discovery-writer-packaging"], "tsx scripts/validate-discovery-writer-packaging.ts");

  const porcelain = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
  assert.equal(porcelain.status, 0, porcelain.stderr);
  const dirty = porcelain.stdout.trim().length > 0;
  const buildArgs = [path.join(root, "scripts/discovery-writer/build.mjs")];
  const release = spawnSync(process.execPath, buildArgs, { cwd: root, encoding: "utf8", timeout: 60_000 });
  let built = release;
  if (dirty) {
    assert.notEqual(release.status, 0);
    assert.match(release.stderr, /dirty working tree/);
    built = spawnSync(process.execPath, [...buildArgs, "--development"], { cwd: root, encoding: "utf8", timeout: 60_000 });
  }
  assert.equal(built.status, 0, built.stderr);
  const artifactDir = built.stdout.trim().split("\n")[0];
  assert.ok(artifactDir?.includes(`${path.sep}.local${path.sep}discovery-writer${path.sep}`));
  const names = readdirSync(artifactDir);
  assert.deepEqual(names.filter((name) => name.endsWith(".service")), []);
  assert.equal(names.some((name) => name.includes(".env")), false);
  for (const name of names) assert.doesNotMatch(name, /\.pem$|id_rsa|credentials|postgres\.json/);

  const manifest = JSON.parse(readFileSync(path.join(artifactDir, "manifest.json"), "utf8")) as {
    gitCommit: string;
    development: boolean;
    release: boolean;
    inert: boolean;
    indexingEnabled: boolean;
    systemdUnit: null;
    restartPolicy: null;
    writerFencingMigrationApplied: boolean;
    liveProductionActivationApproved: boolean;
    canonicalHistoryPruneEnabled: boolean;
    sqlRuntimeSubstitution: boolean;
    selfContained: boolean;
    files: Array<{ path: string; bytes: number; sha256: string }>;
    runtime: { externalDependencies: Array<{ name: string; required: boolean }> };
    linuxArm64: { dependencyInstall: string };
    build: { command: string; commandsNotInvoked: string[] };
  };
  assert.equal(manifest.development, dirty);
  assert.equal(manifest.release, !dirty);
  assert.equal(artifactDir?.includes("+development"), dirty);
  assert.equal(manifest.inert, true);
  assert.equal(manifest.indexingEnabled, false);
  assert.equal(manifest.systemdUnit, null);
  assert.equal(manifest.restartPolicy, null);
  assert.equal(manifest.writerFencingMigrationApplied, false);
  assert.equal(manifest.liveProductionActivationApproved, false);
  assert.equal(manifest.canonicalHistoryPruneEnabled, false);
  assert.equal(manifest.sqlRuntimeSubstitution, false);
  assert.equal(manifest.selfContained, true);
  assert.equal(manifest.linuxArm64.dependencyInstall, "none");
  assert.equal(
    manifest.build.command,
    dirty ? "node scripts/discovery-writer/build.mjs --development" : "node scripts/discovery-writer/build.mjs",
  );
  assert.ok(manifest.build.commandsNotInvoked.includes("pnpm build"));
  assert.ok(manifest.build.commandsNotInvoked.includes("prisma migrate"));
  const required = manifest.runtime.externalDependencies.filter((item) => item.required);
  assert.deepEqual(required.map((item) => item.name), ["node"]);
  assert.equal(manifest.runtime.externalDependencies.some((item) => item.name === "pg-native" && item.required === false), true);

  const writerPath = path.join(artifactDir, "writer.mjs");
  const writer = readFileSync(writerPath);
  assert.equal(writer.length, manifest.files[0]?.bytes);
  assert.equal(sha256(writer), manifest.files[0]?.sha256);
  assert.equal(readFileSync(path.join(artifactDir, "writer.mjs.sha256"), "utf8").startsWith(manifest.files[0]?.sha256 ?? "missing"), true);
  const writerText = writer.toString("utf8");
  assert.doesNotMatch(writerText, /sql-runtime|hosted-migrate/);
  assert.match(writerText, /WRITER_FENCING_MIGRATION_APPLIED is false/);
  assert.match(writerText, /separate production activation approval/);
  assert.doesNotMatch(writerText, /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:^|[^A-Za-z0-9])AKIA[0-9A-Z]{16}(?=[^A-Za-z0-9]|$)/);

  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  assert.equal(head.status, 0);
  assert.equal(manifest.gitCommit, head.stdout.trim());

  const baseEnv = { PATH: process.env.PATH ?? "", HOME: artifactDir };
  const fenced = runWriter(writerPath, {
    ...baseEnv,
    ROBINHOOD_CHAIN_ID: "4663",
    DISCOVERY_VENUES: "uniswap-v2",
    DISCOVERY_MAX_WINDOWS: "1",
    DISCOVERY_END_BLOCK: "122046292",
  });
  assert.equal(fenced.status, 1, fenced.stdout + fenced.stderr);
  assert.match(`${fenced.stdout}\n${fenced.stderr}`, /WRITER_FENCING_MIGRATION_APPLIED is false/);
  assert.doesNotMatch(`${fenced.stdout}\n${fenced.stderr}`, /network call refused/);

  const activation = runWriter(writerPath, { ...baseEnv, ROBINHOOD_CHAIN_ID: "4663" });
  assert.equal(activation.status, 1, activation.stdout + activation.stderr);
  assert.match(`${activation.stdout}\n${activation.stderr}`, /production activation approval/);
  assert.doesNotMatch(`${activation.stdout}\n${activation.stderr}`, /network call refused/);
  console.log(`PASS discovery writer package is inert (${manifest.files[0]?.bytes} bytes, ${manifest.files[0]?.sha256})`);
}

main();
