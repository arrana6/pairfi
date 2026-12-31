/**
 * Detect missing runtime files in the Next.js serverless package.
 *
 * Webpack rewrites import.meta.url to the build-machine path. A route can
 * compile locally and still fail on Vercel with ENOENT for a docs/SQL file
 * that never entered the traced function bundle, or that is opened from
 * /vercel/build instead of the packaged project root.
 *
 * Requires a production `next build`. No RPC, database, or writer activation.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(".");
const FENCE_SQL = "docs/discovery/discovery-writer-fence-v1.sql";
const FENCE_SHA256 = "d484c400ad46962e0bf6094d08b60236c6b4b635ed68c21e544686b13ae39c88";
const REQUIRED_ROUTES = ["config", "terminal/markets", "assets", "markets/[pairId]", "narratives"] as const;
const RUNTIME_FILES = [
  "contracts/deployments/46630.json",
  "contracts/deployments/46630.test-assets.json",
  FENCE_SQL,
  "docs/discovery/discovery-writer-commit-fence-v1.sql",
  "docs/discovery/discovery-writer-commit-fence-v1-production.sql",
  "docs/discovery/discovery-ingest-staging-v1.sql",
] as const;
const SQL_LOADERS = [
  "lib/discovery/writer-fence.ts",
  "lib/discovery/writer-commit-fence.ts",
  "lib/discovery/ingest/pg-staging.ts",
] as const;
const CWD_LOADERS = [
  ...SQL_LOADERS,
  "lib/chain/deployment.server.ts",
  "lib/trading/address-verify.server.ts",
] as const;
const ALLOWED_LIB_FS_READERS = new Set([
  ...CWD_LOADERS,
  "lib/verification/workflow.ts",
  "lib/verification/build-metadata.ts",
]);
const FOUNDRY_RUNTIME_MARKERS = [
  "lib/verification/workflow.ts",
  "lib/verification/build-metadata.ts",
  "contracts/out/PairFiToken.sol/PairFiToken.json",
];

function sha256(bytes: string | Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path, acc);
    else acc.push(path);
  }
  return acc;
}

function tracedFiles(manifest: string): string[] {
  assert.equal(existsSync(manifest), true, `missing ${relative(root, manifest)}. Run a production Next.js build first.`);
  const trace = JSON.parse(readFileSync(manifest, "utf8")) as { files: string[] };
  return trace.files.map((file) => resolve(dirname(manifest), file));
}

function sourceReadsRuntimeFile(source: string, file: string): boolean {
  return source.includes(file) || source.includes(file.split("/").at(-1) ?? file);
}

function assertIncludesRuntimeFiles(label: string, traced: string[], files: readonly string[] = RUNTIME_FILES) {
  for (const file of files) {
    assert.equal(
      traced.includes(resolve(file)),
      true,
      `${label}: ${file} is absent from the server bundle`,
    );
  }
}

function compiledLoaders(needle: string): string[] {
  const hits: string[] = [];
  const chunkDir = resolve(".next/server/chunks");
  if (existsSync(chunkDir)) {
    for (const name of readdirSync(chunkDir)) {
      if (!name.endsWith(".js")) continue;
      const text = readFileSync(join(chunkDir, name), "utf8");
      if (text.includes(needle)) hits.push(text);
    }
  }
  for (const file of [resolve(".next/server/middleware.js"), resolve(".next/server/proxy.js")]) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    if (text.includes(needle)) hits.push(text);
  }
  return hits;
}

function main() {
  const nextConfig = readFileSync(resolve("next.config.ts"), "utf8");
  for (const file of RUNTIME_FILES) {
    assert.equal(existsSync(resolve(file)), true, `missing runtime file ${file}`);
    assert.match(nextConfig, new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(nextConfig, /outputFileTracingIncludes/);
  assert.match(nextConfig, /\bproxy\s*:/);
  assert.match(nextConfig, /\bmiddleware\s*:/);

  const fenceBytes = readFileSync(resolve(FENCE_SQL), "utf8");
  assert.equal(sha256(fenceBytes), FENCE_SHA256);

  for (const loader of CWD_LOADERS) {
    const source = readFileSync(resolve(loader), "utf8");
    assert.match(source, /process\.cwd\(\)/, `${loader} must load packaged files from process.cwd()`);
  }
  const fenceSource = readFileSync(resolve("lib/discovery/writer-fence.ts"), "utf8");
  assert.match(fenceSource, /docs\/discovery\/discovery-writer-fence-v1\.sql/);
  assert.equal(fenceSource.includes("export const WRITER_FENCING_MIGRATION_APPLIED = false;"), true);
  assert.equal(fenceSource.includes("join(process.cwd(), WRITER_FENCE_MIGRATION_SQL_RELATIVE)"), true);
  const commitSource = readFileSync(resolve("lib/discovery/writer-commit-fence.ts"), "utf8");
  assert.equal(commitSource.includes("export const WRITER_COMMIT_FENCE_MIGRATION_APPLIED = false;"), true);

  const libFiles = walk(resolve("lib")).filter((file) => file.endsWith(".ts") || file.endsWith(".tsx"));
  const discovered = new Set<string>();
  for (const file of libFiles) {
    const source = readFileSync(file, "utf8");
    if (!source.includes("readFileSync") && !source.includes('from "node:fs"') && !source.includes("from 'node:fs'")) continue;
    const rel = relative(root, file);
    if (rel.startsWith(`lib${join("/", "generated")}`)) continue;
    assert.equal(
      ALLOWED_LIB_FS_READERS.has(rel),
      true,
      `${rel} reads the filesystem at runtime and is not in the packaging inventory`,
    );
    for (const runtimeFile of RUNTIME_FILES) {
      if (sourceReadsRuntimeFile(source, runtimeFile)) discovered.add(runtimeFile);
    }
  }
  for (const file of RUNTIME_FILES) {
    assert.equal(discovered.has(file), true, `lib runtime reader for ${file} was not found`);
  }

  for (const route of REQUIRED_ROUTES) {
    const traced = tracedFiles(resolve(`.next/server/app/api/${route}/route.js.nft.json`));
    assertIncludesRuntimeFiles(route, traced);
  }

  const apiRoot = resolve(".next/server/app/api");
  const manifests = walk(apiRoot).filter((file) => file.endsWith("route.js.nft.json"));
  assert.ok(manifests.length > 0, "no API route traces found");
  for (const manifest of manifests) {
    const traced = tracedFiles(manifest);
    assertIncludesRuntimeFiles(relative(root, manifest), traced);
    const foundryHit = FOUNDRY_RUNTIME_MARKERS.some((marker) => traced.some((file) => file.endsWith(marker) || file.endsWith(join(...marker.split("/")))));
    assert.equal(
      foundryHit,
      false,
      `${relative(root, manifest)} traces Foundry verification artifacts that are not part of the Next.js API package`,
    );
  }

  const pageManifests = walk(resolve(".next/server/app")).filter((file) => file.endsWith(".nft.json") && !file.includes(`${join("app", "api")}`));
  assert.ok(pageManifests.length > 0, "no page traces found");
  for (const manifest of pageManifests) {
    assertIncludesRuntimeFiles(relative(root, manifest), tracedFiles(manifest));
  }

  const middlewareManifest = resolve(".next/server/middleware.js.nft.json");
  const middlewareJs = resolve(".next/server/middleware.js");
  assert.equal(existsSync(middlewareManifest), true, "missing middleware NFT trace");
  assert.equal(existsSync(middlewareJs), true, "missing compiled middleware.js");
  const middlewareSource = readFileSync(middlewareJs, "utf8");
  const middlewareTraced = tracedFiles(middlewareManifest);
  if (middlewareSource.includes("discovery-writer-fence-v1.sql") || middlewareSource.includes("contracts/deployments")) {
    assertIncludesRuntimeFiles("middleware", middlewareTraced);
  }
  assert.equal(
    FOUNDRY_RUNTIME_MARKERS.some((marker) => middlewareTraced.some((file) => file.endsWith(marker))),
    false,
    "middleware traces Foundry verification artifacts that are not part of the Next.js package",
  );

  const fenceChunks = compiledLoaders("discovery-writer-fence-v1.sql");
  assert.ok(fenceChunks.length > 0, "compiled server chunks do not load discovery-writer-fence-v1.sql");
  for (const text of fenceChunks) {
    assert.match(
      text,
      /process\.cwd\(\)/,
      "compiled writer-fence load still depends only on the build-machine import.meta.url path",
    );
    assert.doesNotMatch(
      text,
      /file:\/\/\/vercel\/build\/lib\/discovery\/writer-fence\.ts/,
      "compiled chunk still opens the fence SQL from the Vercel build directory",
    );
  }

  console.log("Runtime file tracing: PASS");
}

main();
