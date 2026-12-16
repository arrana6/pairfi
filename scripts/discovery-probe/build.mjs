/**
 * Offline package for the disposable PostgreSQL runtime probe.
 *
 * This script never runs pnpm build, next build, scripts/hosted-migrate.mjs,
 * prisma migrate, prisma generate, or a database command. It does not start
 * the probe and it does not substitute the Discovery API SQL runtime.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { builtinModules, createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const esbuild = createRequire(require.resolve("tsx"))("esbuild");

const ENTRY = "scripts/discovery-probe/main.ts";
const ARTIFACT_NAME = "probe.mjs";
const FORBIDDEN_NAME = /(\.env($|\.))|\.pem$|id_rsa|credentials\.json|postgres\.json|\.service$/i;
const FORBIDDEN_INPUT = [
  "indexer/discovery/index.ts",
  "lib/discovery/writer-startup.ts",
  "lib/discovery/writer-fence.ts",
  "lib/discovery/writer-lock.ts",
  "sql-runtime",
];
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(?:^|[^A-Za-z0-9])AKIA[0-9A-Z]{16}(?=[^A-Za-z0-9]|$)/,
  /postgres(?:ql)?:\/\/[^/\s'"]+:[^@\s'"]+@/i,
];

function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function packageVersion(name) {
  let dir = path.dirname(require.resolve(name));
  while (dir !== path.dirname(dir)) {
    const file = path.join(dir, "package.json");
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (parsed.name === name) return parsed.version;
    }
    dir = path.dirname(dir);
  }
  throw new Error(`Cannot resolve the installed version of ${name}.`);
}

function assertBundleSafe(metafile, outfile) {
  const inputs = Object.keys(metafile.inputs);
  for (const forbidden of FORBIDDEN_INPUT) {
    if (inputs.some((file) => file.includes(forbidden))) {
      throw new Error(`Probe bundle includes forbidden input ${forbidden}.`);
    }
  }
  if (!inputs.some((file) => file.endsWith("query_compiler_fast_bg.postgresql.wasm-base64.mjs"))) {
    throw new Error("Prisma wasm query compiler was not bundled.");
  }
  if (!inputs.some((file) => file.includes("lib/generated/prisma/client.ts"))) {
    throw new Error("Generated Prisma client was not bundled.");
  }
  if (!inputs.some((file) => file.includes("@prisma/adapter-pg") || file.includes("@prisma+adapter-pg"))) {
    throw new Error("@prisma/adapter-pg was not bundled.");
  }
  if (!inputs.some((file) => file.includes("/pg/"))) {
    throw new Error("pg was not bundled.");
  }
  const output = metafile.outputs[outfile] ?? Object.values(metafile.outputs)[0];
  const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
  const unexpected = [];
  for (const item of output.imports ?? []) {
    if (!item.external) continue;
    if (item.path === "pg-native" || builtins.has(item.path)) continue;
    unexpected.push(item.path);
  }
  if (unexpected.length > 0) throw new Error(`Probe bundle has unexpected external dependencies: ${unexpected.join(", ")}`);
  const text = readFileSync(outfile, "utf8");
  if (text.includes("sql-runtime") || text.includes("hosted-migrate")) {
    throw new Error("Probe bundle references sql-runtime or hosted-migrate.");
  }
  if (!text.includes("dexomo_probe_")) {
    throw new Error("Probe bundle does not contain the disposable database prefix.");
  }
  const secret = SECRET_PATTERNS.map((pattern) => text.match(pattern)?.[0]).find(Boolean);
  if (secret) throw new Error(`Probe bundle contains forbidden secret-like text: ${secret.slice(0, 24)}`);
  if (text.includes("id_rsa") || text.includes(".ssh/")) throw new Error("Probe bundle contains a local key path.");
}

async function compileQueryCompiler() {
  const wasmFile = require.resolve("@prisma/client/runtime/query_compiler_fast_bg.postgresql.wasm-base64.mjs");
  const loaded = await import(pathToFileURL(wasmFile).href);
  if (typeof loaded.wasm !== "string" || loaded.wasm.length < 1000) throw new Error("Prisma query compiler wasm payload is missing.");
  const compiled = await WebAssembly.compile(Buffer.from(loaded.wasm, "base64"));
  if (!compiled) throw new Error("Prisma query compiler wasm did not compile.");
  return { wasmSha256: sha256(Buffer.from(loaded.wasm, "base64")), wasmBytes: Buffer.from(loaded.wasm, "base64").length };
}

function assertArtifactTreeClean(directory) {
  for (const name of readdirSync(directory)) {
    if (FORBIDDEN_NAME.test(name)) throw new Error(`Refusing to leave ${name} in the probe artifact.`);
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) assertArtifactTreeClean(full);
  }
}

async function main() {
  const commit = git(["rev-parse", "HEAD"]);
  const dirtyNames = git(["status", "--porcelain"]).split("\n").map((line) => line.trim()).filter(Boolean);
  const development = process.argv.includes("--development");
  if (dirtyNames.length > 0 && !development) {
    throw new Error("Refusing to package a runtime probe release from a dirty working tree. Commit the source or pass --development for a local-only package.");
  }
  const wasm = await compileQueryCompiler();
  const staging = path.join(root, ".local/discovery-probe-staging");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const outfile = path.join(staging, ARTIFACT_NAME);
  const result = await esbuild.build({
    entryPoints: [path.join(root, ENTRY)],
    outfile,
    bundle: true,
    minify: false,
    legalComments: "none",
    platform: "node",
    target: "node22",
    format: "esm",
    absWorkingDir: root,
    alias: { "@": root },
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
    metafile: true,
    logLevel: "warning",
  });
  assertBundleSafe(result.metafile, outfile);
  const probeBytes = readFileSync(outfile);
  const probeSha = sha256(probeBytes);
  const label = development ? `${commit}+development` : commit;
  const destination = path.join(root, ".local/discovery-probe", `discovery-runtime-probe-node22-${label}`);
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  writeFileSync(path.join(destination, ARTIFACT_NAME), probeBytes);
  const manifest = {
    name: "discovery-runtime-probe",
    purpose: "disposable loopback PostgreSQL connectivity probe",
    target: { os: "ubuntu-24.04", arch: "arm64", node: ">=22" },
    artifactVersion: `node22-${label}`,
    gitCommit: commit,
    development,
    release: !development,
    dirty: development && dirtyNames.length > 0,
    writer: false,
    indexingEnabled: false,
    sqlRuntimeSubstitution: false,
    selfContained: true,
    build: {
      command: development ? "node scripts/discovery-probe/build.mjs --development" : "node scripts/discovery-probe/build.mjs",
      commandsNotInvoked: ["pnpm build", "next build", "scripts/hosted-migrate.mjs", "prisma migrate", "prisma generate", "prisma db push"],
      esbuild: esbuild.version,
      node: process.version,
      platform: os.platform(),
      arch: os.arch(),
      target: "node22",
      format: "esm",
      entry: ENTRY,
      prisma: packageVersion("@prisma/client"),
      prismaAdapter: packageVersion("@prisma/adapter-pg"),
      pg: packageVersion("pg"),
    },
    files: [{ path: ARTIFACT_NAME, bytes: probeBytes.length, sha256: probeSha }],
    prismaQueryCompiler: {
      module: "@prisma/client/runtime/query_compiler_fast_bg.postgresql.wasm-base64.mjs",
      kind: "wasm32",
      compiled: true,
      bytes: wasm.wasmBytes,
      sha256: wasm.wasmSha256,
      linuxArm64NativePackage: false,
    },
    runtime: {
      node: ">=22",
      requiredFiles: [ARTIFACT_NAME, "manifest.json"],
      databaseUrlEnv: "DEXOMO_PROBE_DATABASE_URL",
      externalDependencies: [
        { name: "node", version: ">=22", required: true, reason: "Runs the ESM bundle and its inlined wasm32 query compiler." },
        { name: "pg-native", required: false, reason: "Optional libpq binding. The probe uses pure-JavaScript pg. NODE_PG_FORCE_NATIVE must stay unset." },
      ],
    },
  };
  const manifestPath = path.join(destination, "manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(path.join(destination, "probe.mjs.sha256"), `${probeSha}  ${ARTIFACT_NAME}\n`);
  assertArtifactTreeClean(destination);
  writeFileSync(path.join(destination, "manifest.json.sha256"), `${sha256(readFileSync(manifestPath))}  manifest.json\n`);
  process.stdout.write(`${destination}\n`);
  process.stdout.write(`${probeSha} ${probeBytes.length}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
