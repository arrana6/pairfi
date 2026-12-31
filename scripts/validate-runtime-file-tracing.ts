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
const REQUIRED_ROUTES = ["config", "terminal/markets"] as const;
const RUNTIME_FILES = [
  "contracts/deployments/46630.json",
  "contracts/deployments/46630.test-assets.json",
  FENCE_SQL,
  "docs/discovery/discovery-writer-commit-fence-v1.sql",
  "docs/discovery/discovery-writer-commit-fence-v1-production.sql",
  "docs/discovery/discovery-ingest-staging-v1.sql",
] as const;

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

function tracedFiles(route: string): string[] {
  const manifest = resolve(`.next/server/app/api/${route}/route.js.nft.json`);
  assert.equal(existsSync(manifest), true, `${route}: missing ${relative(root, manifest)}. Run a production Next.js build first.`);
  const trace = JSON.parse(readFileSync(manifest, "utf8")) as { files: string[] };
  return trace.files.map((file) => resolve(dirname(manifest), file));
}

function sourceReadsRuntimeFile(source: string, file: string): boolean {
  return source.includes(file) || source.includes(file.split("/").at(-1) ?? file);
}

function main() {
  const nextConfig = readFileSync(resolve("next.config.ts"), "utf8");
  for (const file of RUNTIME_FILES) {
    assert.equal(existsSync(resolve(file)), true, `missing runtime file ${file}`);
    assert.match(nextConfig, new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }

  const fenceBytes = readFileSync(resolve(FENCE_SQL), "utf8");
  assert.equal(sha256(fenceBytes), FENCE_SHA256);

  const fenceSource = readFileSync(resolve("lib/discovery/writer-fence.ts"), "utf8");
  assert.match(fenceSource, /process\.cwd\(\)/);
  assert.match(fenceSource, /docs\/discovery\/discovery-writer-fence-v1\.sql/);
  assert.equal(fenceSource.includes("export const WRITER_FENCING_MIGRATION_APPLIED = false;"), true);
  assert.equal(fenceSource.includes('join(process.cwd(), WRITER_FENCE_MIGRATION_SQL_RELATIVE)'), true);

  const libFiles = walk(resolve("lib")).filter((file) => file.endsWith(".ts") || file.endsWith(".tsx"));
  const discovered = new Set<string>();
  for (const file of libFiles) {
    const source = readFileSync(file, "utf8");
    if (!source.includes("readFileSync")) continue;
    for (const runtimeFile of RUNTIME_FILES) {
      if (sourceReadsRuntimeFile(source, runtimeFile)) discovered.add(runtimeFile);
    }
  }
  for (const file of RUNTIME_FILES) {
    assert.equal(discovered.has(file), true, `lib runtime reader for ${file} was not found`);
  }

  for (const route of REQUIRED_ROUTES) {
    const traced = tracedFiles(route);
    for (const file of RUNTIME_FILES) {
      assert.equal(
        traced.includes(resolve(file)),
        true,
        `${route}: ${file} is absent from the server bundle`,
      );
    }
  }

  const apiRoot = resolve(".next/server/app/api");
  const manifests = walk(apiRoot).filter((file) => file.endsWith("route.js.nft.json"));
  assert.ok(manifests.length > 0, "no API route traces found");
  for (const manifest of manifests) {
    const trace = JSON.parse(readFileSync(manifest, "utf8")) as { files: string[] };
    const traced = trace.files.map((file) => resolve(dirname(manifest), file));
    const needsFence = traced.some((file) => file.endsWith(`${join("lib", "discovery", "persist.ts")}`) || file.endsWith(FENCE_SQL));
    if (!needsFence) continue;
    assert.equal(
      traced.includes(resolve(FENCE_SQL)),
      true,
      `${relative(root, manifest)} traces Discovery persist/fence code without ${FENCE_SQL}`,
    );
  }

  const chunkDir = resolve(".next/server/chunks");
  const fenceChunks = readdirSync(chunkDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => readFileSync(join(chunkDir, name), "utf8"))
    .filter((text) => text.includes("discovery-writer-fence-v1.sql"));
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
