/**
 * Agent observation must not load Discovery Prisma.
 * Fixture HTTP and an injected reader. No database socket.
 *
 * Run: node --import tsx scripts/validate-agent-observation-boundary.ts
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import module from "node:module";
import { dirname, join, resolve } from "node:path";
import { blankObservationQuery } from "../lib/agents/strategy/observations";
import type { DiscoveryMarketView } from "@/lib/discovery/view";

const root = process.cwd();
const forbidden = /@\/lib\/discovery\/(?:db|queries|queries-local)["']/;
const hits: string[] = [];

type ResolveHook = (
  specifier: string,
  context: unknown,
  nextResolve: (specifier: string, context: unknown) => { url?: string },
) => { url?: string };

const registerHooks = (
  module as typeof module & {
    registerHooks?: (hooks: { resolve: ResolveHook }) => void;
  }
).registerHooks;

if (typeof registerHooks === "function") {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      const url = typeof resolved?.url === "string" ? resolved.url : "";
      if (
        /lib\/discovery\/(?:db|queries|queries-local)(?:\.ts)?["']?$/.test(specifier) ||
        /\/lib\/discovery\/(?:db|queries|queries-local)\.ts/.test(url)
      ) {
        hits.push(`${specifier} -> ${url}`);
      }
      return resolved;
    },
  });
}

function walk(file: string, seen = new Set<string>()) {
  const abs = resolve(file);
  if (seen.has(abs)) return;
  seen.add(abs);
  const source = readFileSync(abs, "utf8");
  assert.doesNotMatch(source, forbidden, abs);
  const specs = [
    ...source.matchAll(/from\s+["']([^"']+)["']/g),
    ...source.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g),
  ].map((match) => match[1]);
  for (const spec of specs) {
    if (spec.startsWith("@/lib/agents/")) walk(join(root, `${spec.slice(2)}.ts`), seen);
    else if (spec.startsWith(".")) {
      const next = resolve(dirname(abs), spec);
      walk(next.endsWith(".ts") ? next : `${next}.ts`, seen);
    } else assert.doesNotMatch(spec, /lib\/discovery\/(?:db|queries|queries-local)/, `${abs} -> ${spec}`);
  }
}

const token = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const quote = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const pool = "0x3333333333333333333333333333333333333333";
const market = {
  chainId: 4663,
  marketKey: `4663:uniswap-v2:${pool}`,
  venueId: "uniswap-v2",
  poolId: pool,
  poolAddress: pool,
  base: { address: token, normalizedAddress: token, symbol: "AAA", metadataStatus: "RESOLVED" },
  quote: { address: quote, normalizedAddress: quote, symbol: "BBB", metadataStatus: "RESOLVED" },
  priceQuote: "1",
  priceUsd: "2",
  liquidityUsd: "3",
  volume24hUsd: "4",
  tradeCount: 1,
  trades24h: 1,
  createdAt: "2026-11-15T00:00:00.000Z",
  lastSwapAt: "2026-11-15T01:00:00.000Z",
  metricsAsOf: "2026-11-15T01:00:00.000Z",
  metricsCoverage: "incomplete",
} as DiscoveryMarketView;

function silenceLiveSources() {
  for (const key of ["DISCOVERY_DATABASE_URL", "DATABASE_URL", "PAIRFI_NATIVE_DATABASE_URL", "AGENTS_DATABASE_URL", "TRANSFER_DATABASE_URL", "PAIRFI_DISCOVERY_API_URL", "PAIRFI_DISCOVERY_API_TOKEN", "PAIRFI_NATIVE_API_URL", "PAIRFI_NATIVE_API_TOKEN", "VERCEL"]) {
    delete process.env[key];
  }
}

export async function main() {
  for (const name of readdirSync("lib/agents/observations")) {
    if (name.endsWith(".ts")) walk(`lib/agents/observations/${name}`);
  }
  walk("lib/agents/strategy/chain-provider.ts");
  walk("lib/agents/observations/index.ts");
  const history = readFileSync("lib/intel/terminal/history.ts", "utf8");
  const httpHistory = history.slice(history.indexOf("async function httpDiscoveryHistory"));
  assert.ok(httpHistory.length > 0);
  assert.doesNotMatch(httpHistory, /discovery\/db|discovery\/queries/);
  assert.match(readFileSync("lib/agents/strategy/chain-provider.ts", "utf8"), /discovery:\s*"http"/);
  assert.match(readFileSync("lib/agents/observations/index.ts", "utf8"), /discovery:\s*"http"/);

  const saved = { ...process.env };
  const originalFetch = globalThis.fetch;
  try {
    silenceLiveSources();
    const { loadObservationCatalog } = await import("../lib/agents/observations/catalog");
    const { createRobinhoodObservationProvider } = await import("../lib/agents/strategy/chain-provider");
    const closed = await loadObservationCatalog({ chainId: 4663, token, limit: 1 });
    assert.equal(closed.availability.discovery, "unavailable");
    assert.equal(closed.pools.length, 0);

    const paths: string[] = [];
    process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.test/";
    process.env.PAIRFI_DISCOVERY_API_TOKEN = "boundary-test";
    globalThis.fetch = async (url) => {
      const parsed = new URL(String(url));
      paths.push(`${parsed.pathname}${parsed.search}`);
      if (parsed.pathname.endsWith(`/${pool}`)) {
        return Response.json({ market });
      }
      return Response.json({ markets: [market] });
    };
    const listed = await loadObservationCatalog({ chainId: 4663, token, limit: 2 });
    assert.equal(listed.availability.discovery, "available");
    assert.equal(listed.pools.length, 1);
    assert.equal(listed.pools[0].price, "1");
    assert.deepEqual(paths.sort(), [
      "/markets?chainId=4663&base=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&limit=2",
      "/markets?chainId=4663&quote=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&limit=2",
    ].sort());
    paths.length = 0;
    const exact = await loadObservationCatalog({ chainId: 4663, token, poolId: pool, venue: "uniswap-v2" });
    assert.equal(exact.pools[0].poolId, pool);
    assert.deepEqual(paths, [`/markets/4663/uniswap-v2/${pool}`]);

    silenceLiveSources();
    let fetches = 0;
    globalThis.fetch = async () => { fetches += 1; throw new Error("agent observation fetched without an injected port"); };
    const port = {
      async list() { return [market]; },
      async get() { return market; },
    };
    const injected = await loadObservationCatalog({ chainId: 4663, token, discoveryPort: port });
    assert.equal(injected.pools[0].venue, "uniswap-v2");
    const loaded = await createRobinhoodObservationProvider(undefined, { discoveryPort: port }).load(blankObservationQuery("2026-11-15T05:00:00.000Z", {
      chainId: 4663,
      asset: token,
      venueId: "uniswap-v2",
      poolId: pool,
    }));
    assert.equal(loaded.observations.some((row) => row.subjectRef === token && row.poolId === pool), true);
    assert.equal(fetches, 0);
    assert.deepEqual(hits, []);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
  console.log("PASS agent observation uses Discovery HTTP or an injected port; no Discovery Prisma import");
}

const entry = process.argv[1]?.includes("validate-agent-observation-boundary");
if (entry) main().catch((error) => { console.error(error); process.exitCode = 1; });
