import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Check the generated serverless bundle manifest, not just Next configuration:
// a locally working registry must also receive its required file on Vercel.
const deploymentPath = resolve("contracts/deployments/46630.json");
const fenceSqlPath = resolve("docs/discovery/discovery-writer-fence-v1.sql");
const deployment = JSON.parse(readFileSync(deploymentPath, "utf8"));
assert.equal(deployment.chainId, 46630);
assert.match(deployment.assetRegistry, /^0x[0-9a-fA-F]{40}$/);

function tracedFiles(route: string): string[] {
  const manifest = resolve(`.next/server/app/api/${route}/route.js.nft.json`);
  const trace = JSON.parse(readFileSync(manifest, "utf8")) as { files: string[] };
  return trace.files.map((file) => resolve(dirname(manifest), file));
}

for (const route of ["assets", "config"]) {
  assert(
    tracedFiles(route).includes(deploymentPath),
    `${route}: authoritative 46630 deployment is absent from the server bundle`,
  );
}

for (const route of ["config", "terminal/markets"]) {
  assert(
    tracedFiles(route).includes(fenceSqlPath),
    `${route}: discovery-writer-fence-v1.sql is absent from the server bundle`,
  );
}

const fenceSource = readFileSync(resolve("lib/discovery/writer-fence.ts"), "utf8");
assert.match(fenceSource, /process\.cwd\(\)/);
assert.match(fenceSource, /docs\/discovery\/discovery-writer-fence-v1\.sql/);
assert.equal(fenceSource.includes("export const WRITER_FENCING_MIGRATION_APPLIED = false;"), true);

const nextConfig = readFileSync(resolve("next.config.ts"), "utf8");
assert.match(nextConfig, /docs\/discovery\/discovery-writer-fence-v1\.sql/);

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
}

console.log("Hosted registry/config deployment bundle: PASS");
