/**
 * Executes 6 discovery API route handlers with a Proxy-fake Prisma client and
 * a fetch guard. No socket, PostgreSQL, wallet, or live RPC.
 *
 * Proves: each route is wired, invalid inputs return correct codes,
 * a missing market or asset is 404, an indexed market with no rows is 200,
 * local 6h candles roll up from stored 1h rows, and no route triggers network.
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { PrismaClient } from "../lib/generated/prisma/client";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";

const VALID_ADDR = "0x1111111111111111111111111111111111111111";
const VALID_POOL = "0x2222222222222222222222222222222222222222";
const EMPTY_POOL = "0x3333333333333333333333333333333333333333";
const HOUR_POOL = "0x4444444444444444444444444444444444444444";

function dec(value: string) {
  return { toFixed: () => value };
}

function hourCandle(openTime: string, close: string) {
  return {
    marketId: `4663:uniswap-v2:${HOUR_POOL}`,
    interval: "1h",
    openTime: new Date(openTime),
    open: dec("1"),
    high: dec("2"),
    low: dec("1"),
    close: dec(close),
    openUsd: dec("1"),
    highUsd: dec("2"),
    lowUsd: dec("1"),
    closeUsd: dec(close),
    volumeBase: dec("10"),
    volumeQuote: dec("20"),
    volumeUsd: dec("20"),
    txCount: 2,
    buyCount: 1,
    sellCount: 1,
  };
}

const HOUR_ROWS = [
  hourCandle("2026-11-24T06:00:00.000Z", "1.5"),
  hourCandle("2026-11-24T07:00:00.000Z", "1.8"),
];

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
                where.id.endsWith(EMPTY_POOL) || where.id.endsWith(HOUR_POOL) ? { id: where.id } : null;
            }
            return target[key];
          },
        });
      }
      if (prop === "discoveredCandle") {
        const base = model() as Record<string | symbol, unknown>;
        return new Proxy(base, {
          get(target, key) {
            if (key === "findMany") {
              return async ({ where }: { where: { marketId: string; interval: string } }) =>
                where.marketId.endsWith(HOUR_POOL) && where.interval === "1h" ? HOUR_ROWS : [];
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
    const b = await res.json() as { venues?: unknown; documented?: unknown; freshness?: { classification?: string }; markets?: unknown };
    assert.ok(Array.isArray(b.venues), "status.venues must be array");
    assert.ok(Array.isArray(b.documented), "status.documented must be array");
    assert.equal(b.freshness?.classification, "unavailable", "empty checkpoints must not look current");
    assert.equal(b.markets, 0);
  }

  // 2. markets list — 200
  {
    const { GET } = await import("../app/api/discovery/markets/route");
    const res = await GET(req("/api/discovery/markets"));
    assert.equal(res.status, 200, `markets returned ${res.status}`);
    const body = await res.json() as { markets?: unknown[] };
    assert.deepEqual(body.markets, []);
    const badChain = await GET(req("/api/discovery/markets?chainId=46630"));
    assert.equal(badChain.status, 400, `unsupported chainId should 400, got ${badChain.status}`);
    assert.equal((await badChain.json() as { code?: string }).code, "unsupported_chain_id");
    const badMarketLimit = await GET(req("/api/discovery/markets?limit=abc"));
    assert.equal(badMarketLimit.status, 400, `invalid markets limit should 400, got ${badMarketLimit.status}`);
    assert.equal((await badMarketLimit.json() as { code?: string }).code, "invalid_limit");
    const badBase = await GET(req("/api/discovery/markets?base=0x123"));
    assert.equal(badBase.status, 400, `invalid base should 400, got ${badBase.status}`);
    assert.equal((await badBase.json() as { code?: string }).code, "invalid_address");
    const badVenue = await GET(req("/api/discovery/markets?venue=" + encodeURIComponent("uniswap v2")));
    assert.equal(badVenue.status, 400, `invalid venue should 400, got ${badVenue.status}`);
    assert.equal((await badVenue.json() as { code?: string }).code, "invalid_venue");
    const venueAll = await GET(req("/api/discovery/markets?venue=all"));
    assert.equal(venueAll.status, 200, `venue=all should 200, got ${venueAll.status}`);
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
    const badInterval = await res.json() as { error?: string; code?: string };
    assert.match(badInterval.error ?? "", /Unsupported interval/);
    assert.equal(badInterval.code, "invalid_interval");
    const badLimit = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=5m&limit=abc`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(badLimit.status, 400, `bad candle limit should 400, got ${badLimit.status}`);
    assert.equal((await badLimit.json() as { code?: string }).code, "invalid_limit");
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
    const emptyBody = await empty.json() as { candles?: unknown[]; history?: string };
    assert.deepEqual(emptyBody.candles, []);
    assert.equal(emptyBody.history, "partial-indexed");
    const missingSixHour = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=6h`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(missingSixHour.status, 404, `missing market 6h candles should 404, got ${missingSixHour.status}`);
    const emptySixHour = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/candles?interval=6h`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    assert.equal(emptySixHour.status, 200, `existing market with no 6h candles should 200, got ${emptySixHour.status}`);
    const emptySixHourBody = await emptySixHour.json() as { candles?: unknown[]; history?: string; interval?: string };
    assert.equal(emptySixHourBody.interval, "6h");
    assert.deepEqual(emptySixHourBody.candles, []);
    assert.equal(emptySixHourBody.history, "partial-indexed");
    const rolled = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${HOUR_POOL}/candles?interval=6h`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: HOUR_POOL }) },
    );
    assert.equal(rolled.status, 200, `local 6h rollup should 200, got ${rolled.status}`);
    const rolledBody = await rolled.json() as { candles?: Array<{ t?: string; n?: number }>; history?: string; interval?: string };
    assert.equal(rolledBody.interval, "6h");
    assert.equal(rolledBody.history, "partial-indexed");
    assert.equal(rolledBody.candles?.length, 1);
    assert.equal(rolledBody.candles?.[0]?.t, "2026-11-24T06:00:00.000Z");
    assert.equal(rolledBody.candles?.[0]?.n, 4);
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
    const emptyBody = await empty.json() as { swaps?: unknown[]; nextCursor?: unknown };
    assert.deepEqual(emptyBody.swaps, []);
    assert.equal(emptyBody.nextCursor, null);
    const badMinUsd = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/swaps?minUsd=abc`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    assert.equal(badMinUsd.status, 400, `invalid minUsd should 400, got ${badMinUsd.status}`);
    assert.equal((await badMinUsd.json() as { code?: string }).code, "invalid_min_usd");
    const badSwapLimit = await GET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/swaps?limit=0`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    assert.equal(badSwapLimit.status, 400, `invalid swaps limit should 400, got ${badSwapLimit.status}`);
    assert.equal((await badSwapLimit.json() as { code?: string }).code, "invalid_limit");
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

  // 8b. local catalog with no Discovery database URL is 503, not an empty catalog.
  {
    delete process.env.DISCOVERY_DATABASE_URL;
    const { GET: statusGET } = await import("../app/api/discovery/status/route");
    const { GET: marketsGET } = await import("../app/api/discovery/markets/route");
    const { GET: searchGET } = await import("../app/api/discovery/search/route");
    const { GET: assetGET } = await import("../app/api/discovery/assets/[address]/route");
    const { GET: swapsGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route");
    const { GET: candlesGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
    const status = await statusGET(req("/api/discovery/status"));
    const markets = await marketsGET(req("/api/discovery/markets"));
    const search = await searchGET(req("/api/discovery/search?q=SNP6900"));
    const asset = await assetGET(
      req(`/api/discovery/assets/${VALID_ADDR}`) as any,
      { params: Promise.resolve({ address: VALID_ADDR }) },
    );
    const swaps = await swapsGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/swaps`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    const candles = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/candles?interval=5m`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    for (const [name, res] of [["status", status], ["markets", markets], ["search", search], ["asset", asset], ["swaps", swaps], ["candles", candles]] as const) {
      assert.equal(res.status, 503, `local unset ${name} should 503, got ${res.status}`);
      const body = await res.json() as { error?: string; markets?: unknown; swaps?: unknown; candles?: unknown };
      assert.equal(body.error, "DISCOVERY_DATABASE_URL is not configured.", name);
      assert.equal(body.markets, undefined, name);
      assert.equal(body.swaps, undefined, name);
      assert.equal(body.candles, undefined, name);
    }
    process.env.DISCOVERY_DATABASE_URL = "postgresql://127.0.0.1:1/pairfi_discovery";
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

  // 10. hosted missing market swaps/candles stay 404, matching market detail.
  {
    const { GET: swapsGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route");
    const { GET: candlesGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
    const swaps = await swapsGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/swaps`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(swaps.status, 404, `hosted missing market swaps should 404, got ${swaps.status}`);
    assert.equal((await swaps.json() as { error?: string }).error, "Market not found");
    const candles = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=5m`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(candles.status, 404, `hosted missing market candles should 404, got ${candles.status}`);
    assert.equal((await candles.json() as { error?: string }).error, "Market not found");
    const sixHour = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=6h`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(sixHour.status, 404, `hosted missing market 6h candles should 404, got ${sixHour.status}`);
    assert.equal((await sixHour.json() as { error?: string }).error, "Market not found");
  }

  // 11. hosted oracle 503 stays unavailable, never rewritten as missing or empty.
  {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      netCalls.push(String(input));
      return new Response(JSON.stringify({ error: "discovery_read_unavailable" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const { GET: assetGET } = await import("../app/api/discovery/assets/[address]/route");
    const { GET: swapsGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route");
    const asset = await assetGET(
      req(`/api/discovery/assets/${VALID_ADDR}`) as any,
      { params: Promise.resolve({ address: VALID_ADDR }) },
    );
    assert.equal(asset.status, 503, `hosted unavailable asset should 503, got ${asset.status}`);
    assert.equal((await asset.json() as { error?: string }).error, "Discovery data is unavailable.");
    const swaps = await swapsGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/swaps`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(swaps.status, 503, `hosted unavailable swaps should 503, got ${swaps.status}`);
    assert.equal((await swaps.json() as { error?: string }).error, "Discovery data is unavailable.");
    const { GET: candlesGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
    const candles = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=5m`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(candles.status, 503, `hosted unavailable candles should 503, got ${candles.status}`);
    assert.equal((await candles.json() as { error?: string }).error, "Discovery data is unavailable.");
    const sixHour = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=6h`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(sixHour.status, 503, `hosted unavailable 6h candles should 503, got ${sixHour.status}`);
    assert.equal((await sixHour.json() as { error?: string }).error, "Discovery data is unavailable.");
  }

  // 11b. hosted oracle 400 stays a client error, never rewritten as unavailable.
  {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      netCalls.push(String(input));
      return new Response(JSON.stringify({ error: "invalid_interval" }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const { GET: candlesGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
    const candles = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=5m`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
    );
    assert.equal(candles.status, 400, `hosted rejected candles should 400, got ${candles.status}`);
    assert.equal((await candles.json() as { error?: string }).error, "Invalid discovery request.");
  }

  // 12. hosted Preview with no oracle URL fails closed on every catalog read.
  {
    delete process.env.PAIRFI_DISCOVERY_API_URL;
    delete process.env.PAIRFI_DISCOVERY_API_TOKEN;
    const cases: Array<[string, () => Promise<Response>]> = [
      ["status", async () => (await import("../app/api/discovery/status/route")).GET(req("/api/discovery/status"))],
      ["markets", async () => (await import("../app/api/discovery/markets/route")).GET(req("/api/discovery/markets"))],
      ["asset", async () => (await import("../app/api/discovery/assets/[address]/route")).GET(
        req(`/api/discovery/assets/${VALID_ADDR}`) as any,
        { params: Promise.resolve({ address: VALID_ADDR }) },
      )],
      ["detail", async () => (await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/route")).GET(
        req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}`) as any,
        { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
      )],
      ["swaps", async () => (await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route")).GET(
        req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/swaps`) as any,
        { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
      )],
      ["candles", async () => (await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route")).GET(
        req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=5m`) as any,
        { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
      )],
      ["candles6h", async () => (await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route")).GET(
        req(`/api/discovery/markets/4663/uniswap-v2/${VALID_POOL}/candles?interval=6h`) as any,
        { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: VALID_POOL }) },
      )],
      ["search", async () => (await import("../app/api/discovery/search/route")).GET(req("/api/discovery/search?q=SNP6900"))],
    ];
    for (const [name, run] of cases) {
      const res = await run();
      assert.equal(res.status, 503, `hosted unconfigured ${name} should 503, got ${res.status}`);
      const body = await res.json() as { error?: string; markets?: unknown; swaps?: unknown; candles?: unknown };
      assert.equal(body.error, "Oracle discovery API is not configured", name);
      assert.equal(body.markets, undefined, name);
      assert.equal(body.swaps, undefined, name);
      assert.equal(body.candles, undefined, name);
    }
  }

  // 13. hosted 200 reads keep empty history distinct from a missing market, and 6h rolls 1h.
  {
    process.env.VERCEL = "1";
    process.env.PAIRFI_DISCOVERY_API_URL = "https://oracle.example.test/";
    process.env.PAIRFI_DISCOVERY_API_TOKEN = "test-token";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      netCalls.push(url);
      if (url.includes("/candles?") && url.includes("interval=1h")) {
        return new Response(JSON.stringify({
          interval: "1h",
          history: "partial-indexed",
          candles: [
            { t: "2026-11-24T06:00:00.000Z", o: "1", h: "2", l: "1", c: "1.5", oUsd: "1", hUsd: "2", lUsd: "1", cUsd: "1.5", volumeBase: "10", volumeQuote: "20", volumeUsd: "20", n: 2, buyCount: 1, sellCount: 1 },
            { t: "2026-11-24T07:00:00.000Z", o: "1.5", h: "2", l: "1", c: "1.8", oUsd: "1.5", hUsd: "2", lUsd: "1", cUsd: "1.8", volumeBase: "10", volumeQuote: "20", volumeUsd: "20", n: 2, buyCount: 1, sellCount: 1 },
          ],
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/candles?")) {
        return new Response(JSON.stringify({ interval: "5m", history: "partial-indexed", candles: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/swaps?")) {
        return new Response(JSON.stringify({ swaps: [], nextCursor: null }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "not_found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    const { GET: candlesGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/candles/route");
    const { GET: swapsGET } = await import("../app/api/discovery/markets/[chainId]/[venueId]/[poolId]/swaps/route");
    const emptyCandles = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/candles?interval=5m`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    assert.equal(emptyCandles.status, 200, `hosted empty candles should 200, got ${emptyCandles.status}`);
    const emptyCandleBody = await emptyCandles.json() as { candles?: unknown[]; history?: string };
    assert.deepEqual(emptyCandleBody.candles, []);
    assert.equal(emptyCandleBody.history, "partial-indexed");
    const emptySwaps = await swapsGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${EMPTY_POOL}/swaps`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: EMPTY_POOL }) },
    );
    assert.equal(emptySwaps.status, 200, `hosted empty swaps should 200, got ${emptySwaps.status}`);
    assert.deepEqual(await emptySwaps.json(), { swaps: [], nextCursor: null });
    const rolled = await candlesGET(
      req(`/api/discovery/markets/4663/uniswap-v2/${HOUR_POOL}/candles?interval=6h`) as any,
      { params: Promise.resolve({ chainId: "4663", venueId: "uniswap-v2", poolId: HOUR_POOL }) },
    );
    assert.equal(rolled.status, 200, `hosted 6h rollup should 200, got ${rolled.status}`);
    const rolledBody = await rolled.json() as { interval?: string; history?: string; candles?: Array<{ t?: string; n?: number }> };
    assert.equal(rolledBody.interval, "6h");
    assert.equal(rolledBody.history, "partial-indexed");
    assert.equal(rolledBody.candles?.length, 1);
    assert.equal(rolledBody.candles?.[0]?.t, "2026-11-24T06:00:00.000Z");
    assert.equal(rolledBody.candles?.[0]?.n, 4);
  }

  assert.equal(netCalls.every((url) => url.startsWith("https://oracle.example.test/")), true, `unexpected network: ${netCalls.join(", ")}`);
  console.log("validate-discovery-api-endpoints: 6 routes wired, input validation correct, no network");
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => {
  globalThis.fetch = originalFetch;
  setDiscoveryDatabaseForTests(null);
});
