/**
 * Hosted Discovery read-path import proof.
 *
 * Reproduces the Vercel 500 where status/markets/search/terminal routes
 * evaluated writer-fence.ts and crashed on a missing
 * docs/discovery/discovery-writer-fence-v1.sql. No socket, database, RPC,
 * writer, or provider spend.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

function source(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

function loadedWriterFence(): boolean {
  return Object.keys(require.cache).some((key) => key.includes(`${join("lib", "discovery", "writer-fence")}`));
}

async function main(): Promise<void> {
  const queriesLocal = source("lib/discovery/queries-local.ts");
  assert.doesNotMatch(queriesLocal, /from ["']\.\/backfill["']/);
  assert.match(queriesLocal, /from ["']\.\/history-status["']/);

  const statusRoute = source("app/api/discovery/status/route.ts");
  const marketsRoute = source("app/api/discovery/markets/route.ts");
  const searchRoute = source("app/api/discovery/search/route.ts");
  const terminalRoute = source("app/api/terminal/markets/route.ts");
  const marketDetailRoute = source("app/api/discovery/markets/[chainId]/[venueId]/[poolId]/route.ts");
  const swapsRoute = source("app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route.ts");
  const candlesRoute = source("app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route.ts");
  const assetsRoute = source("app/api/discovery/assets/[address]/route.ts");
  const publicSearchRoute = source("app/api/search/route.ts");
  for (const text of [statusRoute, marketsRoute, searchRoute, terminalRoute, marketDetailRoute, swapsRoute, candlesRoute, assetsRoute, publicSearchRoute]) {
    assert.doesNotMatch(text, /writer-fence/);
  }

  const { CATALOG_TARGET_VENUE, historyScanComplete } = await import("../lib/discovery/history-status");
  assert.equal(CATALOG_TARGET_VENUE, "catalog-target");
  assert.equal(historyScanComplete({ lastBlock: 10n }, 11n), true);
  assert.equal(historyScanComplete({ lastBlock: 9n }, 11n), false);
  assert.equal(historyScanComplete(undefined, 11n), false);

  await import("../lib/discovery/queries-local");
  assert.equal(loadedWriterFence(), false, "queries-local must not load writer-fence");

  await import("../lib/discovery/queries");
  assert.equal(loadedWriterFence(), false, "hosted queries dispatcher must not load writer-fence");

  await import("../app/api/discovery/status/route");
  assert.equal(loadedWriterFence(), false, "discovery status route must not load writer-fence");

  await import("../app/api/discovery/markets/route");
  assert.equal(loadedWriterFence(), false, "discovery markets route must not load writer-fence");

  await import("../app/api/discovery/search/route");
  assert.equal(loadedWriterFence(), false, "discovery search route must not load writer-fence");

  await import("../app/api/terminal/markets/route");
  assert.equal(loadedWriterFence(), false, "terminal markets route must not load writer-fence");

  await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/route");
  assert.equal(loadedWriterFence(), false, "market detail route must not load writer-fence");

  await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route");
  assert.equal(loadedWriterFence(), false, "swaps route must not load writer-fence");

  await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
  assert.equal(loadedWriterFence(), false, "candles route must not load writer-fence");

  await import("../app/api/discovery/assets/[address]/route");
  assert.equal(loadedWriterFence(), false, "asset route must not load writer-fence");

  await import("../app/api/search/route");
  assert.equal(loadedWriterFence(), false, "public search route must not load writer-fence");

  const child = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `
        await import(${JSON.stringify(join(root, "app/api/discovery/status/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/discovery/markets/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/discovery/search/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/terminal/markets/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/discovery/markets/[chainId]/[venueId]/[poolId]/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/discovery/assets/[address]/route.ts"))});
        await import(${JSON.stringify(join(root, "app/api/search/route.ts"))});
        console.log("hosted-read-import: ok");
      `,
    ],
    { cwd: root, encoding: "utf8", env: { ...process.env, VERCEL: "1" } },
  );
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.match(child.stdout, /hosted-read-import: ok/);

  console.log("validate-discovery-hosted-read-import: ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
