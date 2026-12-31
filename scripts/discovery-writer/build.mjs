/**
 * Offline package for the Robinhood Chain 4663 Discovery writer.
 *
 * This script never runs pnpm build, next build, scripts/hosted-migrate.mjs,
 * prisma migrate, prisma generate, or a database command. It does not start
 * the writer and it does not install a service.
 *
 * Prisma 7.10.0 ships a wasm32 query compiler, not a platform engine binary.
 * esbuild inlines that compiler, the generated client, @prisma/adapter-pg, and
 * the pure-JavaScript pg driver. The Discovery API sql-runtime substitution is
 * not used. Optional pg-native stays external and is not required.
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

const FENCE_SQL = "docs/discovery/discovery-writer-fence-v1.sql";
const ENTRY = "indexer/discovery/index.ts";
const ARTIFACT_NAME = "writer.mjs";
const FORBIDDEN_NAME = /(\.env($|\.))|\.pem$|id_rsa|credentials\.json|postgres\.json|\.service$/i;
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(?:^|[^A-Za-z0-9])AKIA[0-9A-Z]{16}(?=[^A-Za-z0-9]|$)/,
  /postgres(?:ql)?:\/\/[^/\s'"]+:[^@\s'"]+@/i,
];

const FENCE_READ = `function loadWriterFenceMigrationSql(): string {
  try {
    return readFileSync(join(process.cwd(), WRITER_FENCE_MIGRATION_SQL_RELATIVE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../docs/discovery/discovery-writer-fence-v1.sql"),
    "utf8",
  );
}`;
const FENCE_EXPORT = "export const WRITER_FENCE_MIGRATION_SQL = loadWriterFenceMigrationSql();";

function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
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

function inlineFenceSql(sqlText) {
  return {
    name: "inline-writer-fence-sql",
    setup(build) {
      build.onLoad({ filter: /\/writer-fence\.ts$/ }, (args) => {
        const source = readFileSync(args.path, "utf8");
        if (!source.includes(FENCE_READ) || !source.includes(FENCE_EXPORT)) {
          return {
            errors: [{
              text: "writer-fence.ts no longer loads the checksummed SQL from its static path. Refusing to package a writer that would read a missing file at startup.",
            }],
          };
        }
        return {
          contents: source.replace(FENCE_EXPORT, `export const WRITER_FENCE_MIGRATION_SQL = ${JSON.stringify(sqlText)};`),
          loader: "ts",
          resolveDir: path.dirname(args.path),
        };
      });
    },
  };
}

function assertBundleSafe(metafile, outfile) {
  const inputs = Object.keys(metafile.inputs);
  if (inputs.some((file) => file.includes("sql-runtime"))) {
    throw new Error("Refusing to package the Discovery API sql-runtime Prisma substitution.");
  }
  if (!inputs.some((file) => file.endsWith("query_compiler_fast_bg.postgresql.wasm-base64.mjs"))) {
    throw new Error("Prisma wasm query compiler was not bundled. Refusing an artifact that would need a platform engine at runtime.");
  }
  if (!inputs.some((file) => file.includes("lib/generated/prisma/client.ts"))) {
    throw new Error("Generated Prisma client was not bundled.");
  }
  const output = metafile.outputs[outfile] ?? Object.values(metafile.outputs)[0];
  const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
  const unexpected = [];
  for (const item of output.imports ?? []) {
    if (!item.external) continue;
    const spec = item.path;
    if (spec === "pg-native" || builtins.has(spec)) continue;
    unexpected.push(spec);
  }
  if (unexpected.length > 0) {
    throw new Error(`Writer bundle has unexpected external dependencies: ${unexpected.join(", ")}`);
  }
  const text = readFileSync(outfile, "utf8");
  if (text.includes("sql-runtime") || text.includes("hosted-migrate")) {
    throw new Error("Writer bundle references sql-runtime or hosted-migrate.");
  }
  if (!text.includes("WRITER_FENCING_MIGRATION_APPLIED is false")) {
    throw new Error("Writer bundle does not contain the fence refusal. Refusing a package that could start.");
  }
  if (!text.includes("separate production activation approval")) {
    throw new Error("Writer bundle does not contain the production-activation refusal.");
  }
  const secret = SECRET_PATTERNS.map((pattern) => text.match(pattern)?.[0]).find(Boolean);
  if (secret) throw new Error(`Writer bundle contains forbidden secret-like text: ${secret.slice(0, 24)}`);
  if (text.includes("id_rsa") || text.includes(".ssh/")) {
    throw new Error("Writer bundle contains a local key path.");
  }
}

async function compileQueryCompiler() {
  const wasmFile = require.resolve("@prisma/client/runtime/query_compiler_fast_bg.postgresql.wasm-base64.mjs");
  const loaded = await import(pathToFileURL(wasmFile).href);
  if (typeof loaded.wasm !== "string" || loaded.wasm.length < 1000) {
    throw new Error("Prisma query compiler wasm payload is missing.");
  }
  const compiled = await WebAssembly.compile(Buffer.from(loaded.wasm, "base64"));
  if (!compiled) throw new Error("Prisma query compiler wasm did not compile.");
  return { wasmSha256: sha256(Buffer.from(loaded.wasm, "base64")), wasmBytes: Buffer.from(loaded.wasm, "base64").length };
}

function assertArtifactTreeClean(directory) {
  for (const name of readdirSync(directory)) {
    if (FORBIDDEN_NAME.test(name)) throw new Error(`Refusing to leave ${name} in the writer artifact.`);
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) assertArtifactTreeClean(full);
  }
}

const ACTIVATION_CANDIDATE_GATE = "DEXOMO_ACTIVATION_CANDIDATE_PACKAGE";

function activationCandidateRequested() {
  return process.argv.includes("--activation-candidate");
}

function assertActivationCandidateGate() {
  if (!activationCandidateRequested()) return;
  if (process.argv.some((arg) => arg === "--enable" || arg === "--activate" || arg === "--indexing")) {
    throw new Error("Refusing to package an active Discovery writer. The activation-candidate path cannot enable indexing.");
  }
  if (process.env[ACTIVATION_CANDIDATE_GATE] !== "propose") {
    throw new Error("Activation-candidate packaging requires DEXOMO_ACTIVATION_CANDIDATE_PACKAGE=propose. Refusing to emit an artifact.");
  }
  const flags = [
    ["lib/discovery/writer-fence.ts", "export const WRITER_FENCING_MIGRATION_APPLIED = false;"],
    ["lib/discovery/writer-controls.ts", "export const LIVE_PRODUCTION_ACTIVATION_APPROVED = false;"],
    ["lib/discovery/canonical-store.ts", "export const CANONICAL_HISTORY_PRUNE_ENABLED: boolean = false;"],
    ["lib/discovery/contract-creation.ts", "export const CONTRACT_DISCOVERY_INDEXER_ENABLED = false;"],
    ["lib/discovery/head-publication.ts", "export const DISCOVERY_HEAD_PUBLICATION_ENABLED = false;"],
  ];
  for (const [file, needle] of flags) {
    const text = readFileSync(path.join(root, file), "utf8");
    if (!text.includes(needle)) {
      throw new Error(`Refusing activation-candidate packaging because ${file} is not fail-closed.`);
    }
  }
}

async function main() {
  assertActivationCandidateGate();
  const candidate = activationCandidateRequested();
  const sqlPath = path.join(root, FENCE_SQL);
  if (!existsSync(sqlPath)) throw new Error(`Missing ${FENCE_SQL}`);
  const sqlText = readFileSync(sqlPath, "utf8");
  const commit = git(["rev-parse", "HEAD"]);
  const dirtyNames = git(["status", "--porcelain"]).split("\n").map((line) => line.trim()).filter(Boolean);
  const development = process.argv.includes("--development");
  if (process.argv.includes("--dirty")) {
    throw new Error("Refusing --dirty. A release package requires a clean tree. A local package uses --development.");
  }
  if (dirtyNames.length > 0 && !development) {
    throw new Error("Refusing to package a Discovery writer release from a dirty working tree. Commit the source or pass --development for a local-only package.");
  }
  const wasm = await compileQueryCompiler();
  const staging = path.join(root, ".local/discovery-writer-staging");
  rmSync(staging, { recursive: true, force: true });
  rmSync(path.join(root, ".local/discovery-writer-probe"), { recursive: true, force: true });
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
    plugins: [inlineFenceSql(sqlText)],
    banner: {
      js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
    },
    metafile: true,
    logLevel: "warning",
  });
  assertBundleSafe(result.metafile, outfile);
  const writerBytes = readFileSync(outfile);
  const writerSha = sha256(writerBytes);
  const label = development ? `${commit}+development` : commit;
  const artifactRoot = candidate ? ".local/discovery-writer-activation-candidate" : ".local/discovery-writer";
  const destination = path.join(root, artifactRoot, `discovery-writer-4663-${label}`);
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(destination, { recursive: true });
  const finalWriter = path.join(destination, ARTIFACT_NAME);
  writeFileSync(finalWriter, writerBytes);
  const manifest = {
    name: candidate ? "discovery-writer-activation-candidate" : "discovery-writer",
    kind: candidate ? "activation-candidate" : "inert-release",
    chainId: 4663,
    artifactVersion: `4663-${label}`,
    gitCommit: commit,
    development,
    release: !development,
    dirty: development && dirtyNames.length > 0,
    dirtyPaths: development ? dirtyNames : [],
    inert: true,
    activationCandidate: candidate,
    deployable: false,
    indexingEnabled: false,
    systemdUnit: null,
    restartPolicy: null,
    writerFencingMigrationApplied: false,
    liveProductionActivationApproved: false,
    canonicalHistoryPruneEnabled: false,
    sqlRuntimeSubstitution: false,
    selfContained: true,
    build: {
      command: development ? "node scripts/discovery-writer/build.mjs --development" : "node scripts/discovery-writer/build.mjs",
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
      dotenv: packageVersion("dotenv"),
    },
    files: [
      { path: ARTIFACT_NAME, bytes: writerBytes.length, sha256: writerSha },
    ],
    inlinedInputs: [
      { path: FENCE_SQL, bytes: Buffer.byteLength(sqlText), sha256: sha256(sqlText), executed: false },
    ],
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
      externalDependencies: [
        { name: "node", version: ">=22", required: true, reason: "Runs the ESM bundle and its inlined wasm32 query compiler." },
        { name: "pg-native", required: false, reason: "Optional libpq binding. The writer uses pure-JavaScript pg. NODE_PG_FORCE_NATIVE must stay unset." },
      ],
    },
    linuxArm64: {
      dependencyInstall: "none",
      reason: "Prisma 7.10.0's PostgreSQL query compiler is wasm32 and is inlined. @prisma/adapter-pg and pg are pure JavaScript and are inlined. No linux-arm64 engine package is installed.",
      fallbackIfEngineBecomesNative: "Stop bundling @prisma/client, @prisma/adapter-pg, and pg. Install those exact lockfile versions for linux/arm64 with pnpm fetch --prod and a supportedArchitectures override of os=linux cpu=arm64. Do not run pnpm build, prisma migrate, or a production database command.",
    },
  };
  const manifestPath = path.join(destination, "manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(path.join(destination, "writer.mjs.sha256"), `${writerSha}  ${ARTIFACT_NAME}\n`);
  assertArtifactTreeClean(destination);
  const manifestBytes = readFileSync(manifestPath);
  writeFileSync(path.join(destination, "manifest.json.sha256"), `${sha256(manifestBytes)}  manifest.json\n`);
  process.stdout.write(`${destination}\n`);
  process.stdout.write(`${writerSha} ${writerBytes.length}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
