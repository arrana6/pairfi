/**
 * Executes discovery search route handlers with a fake catalog and a fetch
 * guard. No socket, PostgreSQL, wallet, live RPC, or chain lookup.
 *
 * A missing Discovery database or hosted oracle must stay a 503. It must not
 * be rewritten into an empty catalog.
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import type { PrismaClient } from "../lib/generated/prisma/client";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";

const TOKEN = "0x1111111111111111111111111111111111111111";
const calls: string[] = [];

function model(): object {
  return new Proxy({}, {
    get(_target, property) {
      if (property === "findMany" || property === "findFirst") return async () => [];
      if (property === "findUnique") return async () => null;
      if (property === "count") return async () => 0;
      return async () => [];
    },
  });
}

function fakeClient(): object {
  return new Proxy({}, {
    get(_target, property) {
      if (property === "$transaction") {
        return async (fn: (tx: object) => Promise<unknown>) => fn(fakeClient());
      }
      if (property === "$queryRaw" || property === "$queryRawUnsafe") return async () => [];
      return model();
    },
  });
}

const fake = fakeClient();
(globalThis as { prisma?: object }).prisma = fake;
setDiscoveryDatabaseForTests(fake as PrismaClient);

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  calls.push(String(input));
  throw new Error(`search endpoint attempted a network call: ${String(input)}`);
}) as typeof fetch;

function request(path: string): NextRequest {
  return new NextRequest(`https://search.example.test${path}`);
}

async function body(response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>;
}

async function main(): Promise<void> {
  const { CONTRACT_SEARCH_READER_CONFIGURED } = await import("../lib/discovery/ca-search-integration");
  const { GET: publicSearch } = await import("../app/api/search/route");
  const { GET: discoverySearch } = await import("../app/api/discovery/search/route");
  assert.equal(CONTRACT_SEARCH_READER_CONFIGURED, false);
  delete process.env.PAIRFI_DISCOVERY_API_URL;
  delete process.env.PAIRFI_DISCOVERY_API_TOKEN;
  delete process.env.PAIRFI_NATIVE_API_URL;
  delete process.env.DISCOVERY_CA_CHAIN_LOOKUP;
  delete process.env.VERCEL;
  process.env.DISCOVERY_DATABASE_URL = "postgresql://127.0.0.1:1/pairfi_discovery";

  const publicEmpty = await body(await publicSearch(request("/api/search?q=")));
  const discoveryEmpty = await body(await discoverySearch(request("/api/discovery/search?q=")));
  assert.deepEqual(publicEmpty.markets, []);
  assert.deepEqual(discoveryEmpty.markets, []);
  assert.deepEqual(discoveryEmpty.assets, []);
  assert.equal(calls.length, 0);

  const publicHitRes = await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`));
  const discoveryHitRes = await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`));
  assert.equal(publicHitRes.status, 200, `terminal public search returned ${publicHitRes.status}`);
  assert.equal(discoveryHitRes.status, 200, `discovery search returned ${discoveryHitRes.status}`);
  const publicHit = await body(publicHitRes);
  const discoveryHit = await body(discoveryHitRes);
  const discoveryPlan = discoveryHit.caSearch as { existenceLookup?: string; noPoolClaim?: boolean; outcome?: { code?: string } };
  assert.deepEqual(publicHit.markets, []);
  assert.deepEqual(discoveryHit.markets, []);
  assert.deepEqual(discoveryHit.assets, []);
  assert.equal(publicHit.identity ?? null, null);
  assert.equal(discoveryHit.identity ?? null, null);
  assert.equal(discoveryPlan.existenceLookup, "not_performed");
  assert.equal(discoveryPlan.noPoolClaim, false);
  assert.notEqual(discoveryPlan.outcome?.code, "A");
  assert.equal(publicHit.error, undefined);
  assert.equal(discoveryHit.error, undefined);
  assert.equal(calls.length, 0);

  const publicTextRes = await publicSearch(request("/api/search?scope=terminal&q=ab"));
  const discoveryTextRes = await discoverySearch(request("/api/discovery/search?q=ab"));
  assert.equal(publicTextRes.status, 200);
  assert.equal(discoveryTextRes.status, 200);
  const publicText = await body(publicTextRes);
  const discoveryText = await body(discoveryTextRes);
  assert.equal(publicText.identity ?? null, null);
  assert.equal(discoveryText.identity ?? null, null);
  assert.deepEqual(publicText.markets, []);
  assert.deepEqual(discoveryText.markets, []);
  assert.equal(calls.length, 0);

  const duplicateQ = await discoverySearch(request("/api/discovery/search?q=WETH&q=USDG"));
  assert.equal(duplicateQ.status, 400, `duplicate discovery search q should 400, got ${duplicateQ.status}`);
  assert.equal((await body(duplicateQ)).code, "invalid_request");
  assert.equal(calls.length, 0);

  const invalidRes = await discoverySearch(request("/api/discovery/search?q=0x123"));
  assert.equal(invalidRes.status, 200);
  const invalid = await body(invalidRes);
  assert.equal(invalid.queryStatus, "invalid_address");
  assert.deepEqual(invalid.markets, []);
  assert.equal(calls.length, 0);

  delete process.env.DISCOVERY_DATABASE_URL;
  const localUnset = await discoverySearch(request("/api/discovery/search?q=SNP6900"));
  assert.equal(localUnset.status, 503);
  const localUnsetBody = await body(localUnset);
  assert.equal(localUnsetBody.error, "DISCOVERY_DATABASE_URL is not configured.");
  assert.equal(localUnsetBody.markets, undefined);
  process.env.DISCOVERY_DATABASE_URL = "postgresql://127.0.0.1:1/pairfi_discovery";

  // Hosted Preview must fail closed when the oracle is unset. An empty list
  // would look like "no tokens exist".
  process.env.VERCEL = "1";
  delete process.env.DISCOVERY_DATABASE_URL;
  const hostedMiss = await discoverySearch(request("/api/discovery/search?q=SNP6900"));
  assert.equal(hostedMiss.status, 503);
  const hostedMissBody = await body(hostedMiss);
  assert.equal(hostedMissBody.error, "Oracle discovery API is not configured");
  assert.equal(hostedMissBody.markets, undefined);

  const hostedInvalid = await discoverySearch(request("/api/discovery/search?q=0x123"));
  assert.equal(hostedInvalid.status, 200);
  const hostedInvalidBody = await body(hostedInvalid);
  assert.equal(hostedInvalidBody.queryStatus, "invalid_address");
  assert.equal(calls.length, 0);

  const { configuredContractSearchReader } = await import("../lib/discovery/ca-search-integration");
  assert.equal(configuredContractSearchReader({ DISCOVERY_CA_CHAIN_LOOKUP: "1" }), null);
  assert.equal(configuredContractSearchReader({
    DISCOVERY_CA_CHAIN_LOOKUP: "1",
    PAIRFI_LIVE_RPC_URL: "https://live.example.test",
    ROBINHOOD_MAINNET_RPC_URL: "https://mainnet.example.test",
  }), null);
  assert.equal(configuredContractSearchReader({
    DISCOVERY_CA_CHAIN_LOOKUP: "1",
    DISCOVERY_RPC_URL: "https://rpc.mainnet.chain.robinhood.com",
  }), null);

  console.log("validate-discovery-search-endpoints: both routes agree, no network");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  globalThis.fetch = originalFetch;
  setDiscoveryDatabaseForTests(null);
});
