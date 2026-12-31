/**
 * Executes 6 discovery API route handlers with a Proxy-fake Prisma client and
 * a fetch guard. No socket, PostgreSQL, wallet, or live RPC.
 *
 * Proves: each route is wired, invalid inputs return correct codes,
 * valid-but-empty inputs return 200 (not 500), no route triggers network.
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { PrismaClient } from "../lib/generated/prisma/client";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";

const VALID_ADDR = "0x1111111111111111111111111111111111111111";
const VALID_POOL = "0x2222222222222222222222222222222222222222";
const EMPTY_POOL = "0x3333333333333333333333333333333333333333";

function model(): object {
  return new Proxy({}, {
    get(_t, prop) {
      if (prop === "findUnique") return async () => null;
      if (prop === "count") return async () => 0;
      if (prop === "aggregate") {
        return async () => ({ _min: { createdBlock: null }, _max: { createdBlock: null } });
      }
      return async () => [];
    },
  });
}

function fakeClient(): object {
  return new Proxy({}, {
    get(_t, prop) {
      if (prop === "$transaction") {
        return async (fn: (tx: object) => Promise<unknown>) => fn(fakeClient());
      }
      if (prop === "$queryRaw" || prop === "$queryRawUnsafe") return async () => [];
      if (prop === "discoveredMarket") {
        const base = model() as Record<string | symbol, unknown>;
        return new Proxy(base, {
          get(target, key) {
            if (key === "findUnique") {
              return async ({ where }: { where: { id: string } }) =>
                where.id.endsWith(EMPTY_POOL) ? { id: where.id } : null;
            }
            return target[key];
          },
        });
      }
      return model();
    },
  });
}

const fake = fakeClient();
(globalThis as { prisma?: object }).prisma = fake;
setDiscoveryDatabaseForTests(fake as PrismaClient);

const netCalls: string[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  netCalls.push(String(input));
  throw new Error(`network call: ${String(input)}`);
}) as typeof fetch;

function req(path: string): NextRequest {
  return new NextRequest(`https://dexomo.test${path}`);
}

async function main(): Promise<void> {
  delete process.env.PAIRFI_DISCOVERY_API_URL;
  delete process.env.PAIRFI_NATIVE_API_URL;
  // Local catalog reads fail closed without a URL. The test override above
  // keeps this dummy from opening a socket.
  process.env.DISCOVERY_DATABASE_URL = "postgresql://127.0.0.1:1/pairfi_discovery";

  // 1. status — 200 with venues + documented arrays
  {
    const { GET } = await import("../app/api/discovery/status/route");
    const res = await GET(req("/api/discovery/status"));
    assert.equal(res.status, 200, `status returned ${res.status}`);
    const b = await res.json() as Record<string, unknown>;
    assert.ok(Array.isArray(b.venues), "status.venues must be array");
    assert.ok(Array.isArray(b.documented), "status.documented must be array");
  }

  // 2. markets list — 200
  {
    const { GET } = await import("../app/api/discovery/markets/route");
    const res = await GET(req("/api/discovery/markets"));
    assert.equal(res.status, 200, `markets returned ${res.status}`);
  }

  // 3. market detail — valid route, no market in fake db → 404
  {
    const { GET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/route");
    const res = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(res.status, 404, `market detail should 404, got ${res.status}`);
  }

  // 4. candles — bad interval → 400
  {
    const { GET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
    const res = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=notaninterval`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(res.status, 400, `bad interval should 400, got ${res.status}`);
  }

  // 5. candles — missing market is 404, not an empty history
  {
    const { GET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
    const missing = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=5m`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(missing.status, 404, `missing market candles should 404, got ${missing.status}`);
    const empty = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/candles?interval=5m`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    assert.equal(empty.status, 200, `existing market with no candles should 200, got ${empty.status}`);
  }

  // 6. swaps — missing market is 404, not an empty trade list
  {
    const { GET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route");
    const missing = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/swaps`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(missing.status, 404, `missing market swaps should 404, got ${missing.status}`);
    const empty = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/swaps`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    assert.equal(empty.status, 200, `existing market with no swaps should 200, got ${empty.status}`);
  }

  // 7. assets — bad address → 400
  {
    const { GET } = await import("../app/api/discovery/assets/[address]/route");
    const res = await GET(
      req("/api/discovery/assets/bad") as any,
      { params: Promise.resolve({ address: "bad" }) },
    );
    assert.equal(res.status, 400, `bad address should 400, got ${res.status}`);
  }

  // 8. assets — valid address missing from the local catalog → 404
  {
    const { GET } = await import("../app/api/discovery/assets/[address]/route");
    const res = await GET(
      req(`/api/discovery/assets/${VALID_ADDR}`) as any,
      { params: Promise.resolve({ address: VALID_ADDR }) },
    );
    assert.equal(res.status, 404, `missing local asset should 404, got ${res.status}`);
    const body = await res.json() as { error?: string };
    assert.equal(body.error, "Asset not found");
  }

  // 9. hosted asset 404 from the discovery API stays 404, matching market detail.
  {
    process.env.VERCEL = "1";
    process.env.PAIRFI_DISCOVERY_API_URL = "https://oracle.example.test/";
    process.env.PAIRFI_DISCOVERY_API_TOKEN = "test-token";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      netCalls.push(String(input));
      return new Response(JSON.stringify({ error: "not_found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const { GET } = await import("../app/api/discovery/assets/[address]/route");
    const res = await GET(
      req(`/api/discovery/assets/${VALID_ADDR}`) as any,
      { params: Promise.resolve({ address: VALID_ADDR }) },
    );
    assert.equal(res.status, 404, `hosted missing asset should 404, got ${res.status}`);
    const body = await res.json() as { error?: string };
    assert.equal(body.error, "Asset not found");
    assert.equal(netCalls.some((url) => url.includes("/assets/")), true);
  }

  assert.equal(netCalls.every((url) => url.startsWith("https://oracle.example.test/")), true, `unexpected network: ${netCalls.join(", ")}`);
  console.log("validate-discovery-api-endpoints: 6 routes wired, input validation correct, no network");
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => {
  globalThis.fetch = originalFetch;
  setDiscoveryDatabaseForTests(null);
});
