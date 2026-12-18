/**
 * Executes both search route handlers with a fake catalog and a fetch
 * guard. No socket, PostgreSQL, wallet, or live RPC.
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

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

(globalThis as { prisma?: object }).prisma = new Proxy({}, {
  get: () => model(),
});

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
  delete process.env.PAIRFI_NATIVE_API_URL;
  delete process.env.DISCOVERY_DATABASE_URL;
  delete process.env.DISCOVERY_CA_CHAIN_LOOKUP;

  const publicEmpty = await body(await publicSearch(request("/api/search?q=")));
  const discoveryEmpty = await body(await discoverySearch(request("/api/discovery/search?q=")));
  assert.deepEqual(publicEmpty.markets, []);
  assert.deepEqual(discoveryEmpty.markets, []);
  assert.deepEqual(discoveryEmpty.assets, []);
  assert.equal(calls.length, 0);

  const publicHit = await body(await publicSearch(request(`/api/search?q=${TOKEN}`)));
  const discoveryHit = await body(await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`)));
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

  const publicText = await body(await publicSearch(request("/api/search?q=ab")));
  const discoveryText = await body(await discoverySearch(request("/api/discovery/search?q=ab")));
  assert.equal(publicText.identity ?? null, null);
  assert.equal(discoveryText.identity ?? null, null);
  assert.deepEqual(publicText.markets, []);
  assert.deepEqual(discoveryText.markets, []);
  assert.equal(calls.length, 0);
  console.log("validate-discovery-search-endpoints: both routes agree, no network");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  globalThis.fetch = originalFetch;
});
