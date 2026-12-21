/**
 * Executes both DEXOMO search route handlers against a mocked Discovery API.
 * Fetch is allowed only for that catalog origin. No live RPC, PostgreSQL, or wallet.
 */
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

const TOKEN = "0x1111111111111111111111111111111111111111";
const UNINDEXED = "0x3333333333333333333333333333333333333333";
const POOL = `0x${"cd".repeat(32)}`;
const catalogCalls: string[] = [];
const rpcCalls: string[] = [];

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.startsWith("https://discovery.example.test/")) {
    catalogCalls.push(url);
    const parsed = new URL(url);
    const q = parsed.searchParams.get("q") ?? "";
    if (q.toLowerCase() === TOKEN) {
      return Response.json({
        assets: [{ address: TOKEN, symbol: "ABC", name: "Example", metadataStatus: "RESOLVED" }],
        markets: [{
          marketKey: `4663:uniswap-v2:${POOL}`,
          chainId: 4663,
          venueId: "uniswap-v2",
          poolId: POOL,
          pair: "ABC/USD",
          status: "ACTIVE",
          classification: "OTHER_SUPPORTED_DEX",
          venueName: "Uniswap V2",
          priceUsd: null,
          volume24hUsd: null,
          liquidityUsd: "1000000",
          base: { address: TOKEN, name: "Example", symbol: "ABC" },
          quote: { address: "0x2222222222222222222222222222222222222222", name: "Quote", symbol: "USD" },
        }],
      });
    }
    return Response.json({ assets: [], markets: [] });
  }
  rpcCalls.push(url);
  throw new Error(`search endpoint attempted a non-catalog network call: ${url}`);
}) as typeof fetch;

function request(path: string): NextRequest {
  return new NextRequest(`https://search.example.test${path}`);
}

async function body(response: Response): Promise<Record<string, unknown>> {
  return await response.json() as Record<string, unknown>;
}

async function main(): Promise<void> {
  const { CONTRACT_SEARCH_READER_CONFIGURED } = await import("../lib/discovery/ca-search-integration");
  const { resetContractLookupGuardForTests } = await import("../lib/discovery/ca-lookup-guard");
  const {
    createSimulatedAdmissionStore,
    discoveryRpcAdmissionConnectsForTests,
    resetDiscoveryRpcAdmissionForTests,
    setDiscoveryRpcAdmissionStoreForTests,
  } = await import("../lib/discovery/ca-rpc-admission");
  resetContractLookupGuardForTests();
  resetDiscoveryRpcAdmissionForTests();
  setDiscoveryRpcAdmissionStoreForTests(null);
  const { GET: publicSearch } = await import("../app/api/search/route");
  const { GET: discoverySearch } = await import("../app/api/discovery/search/route");
  assert.equal(CONTRACT_SEARCH_READER_CONFIGURED, false);
  process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.example.test";
  process.env.PAIRFI_DISCOVERY_API_TOKEN = "offline-test-token";
  delete process.env.PAIRFI_NATIVE_API_URL;
  delete process.env.DISCOVERY_DATABASE_URL;
  delete process.env.DISCOVERY_CA_CHAIN_LOOKUP;
  delete process.env.DISCOVERY_RPC_URL;
  delete process.env.ROBINHOOD_MAINNET_RPC_URL;
  delete process.env.PAIRFI_LIVE_RPC_URL;
  delete process.env.REDIS_URL;

  const publicEmpty = await body(await publicSearch(request("/api/search?scope=terminal&q=")));
  const discoveryEmpty = await body(await discoverySearch(request("/api/discovery/search?q=")));
  assert.deepEqual(publicEmpty.markets, []);
  assert.deepEqual(discoveryEmpty.markets, []);
  assert.equal(rpcCalls.length, 0);

  const publicHit = await body(await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`)));
  const publicDefaultHit = await publicSearch(request(`/api/search?q=${TOKEN}`));
  const discoveryHit = await body(await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`)));
  assert.equal(Array.isArray(publicHit.markets) && publicHit.markets.length === 1, true);
  assert.equal(Array.isArray(discoveryHit.markets) && discoveryHit.markets.length === 1, true);
  assert.equal(publicHit.identity ?? null, null);
  assert.equal(discoveryHit.identity ?? null, null);
  assert.equal(publicDefaultHit.status, 200);
  assert.equal((await body(publicDefaultHit)).identity ?? null, null);
  assert.equal((publicHit.markets as Array<{ liquidityUsd?: string }>)[0]?.liquidityUsd, "1000000");
  assert.equal(rpcCalls.length, 0);

  const publicText = await body(await publicSearch(request("/api/search?scope=terminal&q=ABC")));
  const discoveryText = await body(await discoverySearch(request("/api/discovery/search?q=ABC")));
  assert.equal(publicText.identity ?? null, null);
  assert.equal(discoveryText.identity ?? null, null);
  assert.equal(rpcCalls.length, 0);

  const gatedOffUnindexedDefault = await publicSearch(request(`/api/search?q=${UNINDEXED}`));
  const gatedOffUnindexedTerminal = await body(await publicSearch(request(`/api/search?scope=terminal&q=${UNINDEXED}`)));
  const gatedOffUnindexedDiscovery = await body(await discoverySearch(request(`/api/discovery/search?q=${UNINDEXED}`)));
  assert.equal(gatedOffUnindexedDefault.status, 503);
  assert.equal(gatedOffUnindexedTerminal.identity ?? null, null);
  assert.equal(gatedOffUnindexedDiscovery.identity ?? null, null);
  assert.equal(rpcCalls.length, 0);
  assert.equal(discoveryRpcAdmissionConnectsForTests(), 0);

  process.env.DISCOVERY_CA_CHAIN_LOOKUP = "1";
  process.env.PAIRFI_LIVE_RPC_URL = "https://live.example.test";
  process.env.ROBINHOOD_MAINNET_RPC_URL = "https://mainnet.example.test";
  const inheritedLive = await body(await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`)));
  assert.equal((inheritedLive.identity as { resolution?: string; source?: string } | null)?.resolution, "rpc_unavailable");
  assert.equal((inheritedLive.identity as { source?: string } | null)?.source, "missing_provider");
  assert.equal(rpcCalls.length, 0);

  process.env.DISCOVERY_RPC_URL = "https://rpc.example.test";
  const deniedPublic = await body(await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`)));
  const deniedDiscovery = await body(await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`)));
  assert.equal((deniedPublic.identity as { limit?: string; resolution?: string } | null)?.limit, "admission");
  assert.equal((deniedDiscovery.identity as { limit?: string; resolution?: string } | null)?.limit, "admission");
  assert.equal((deniedPublic.identity as { resolution?: string } | null)?.resolution, "rpc_unavailable");
  assert.equal(Array.isArray(deniedPublic.markets) && deniedPublic.markets.length === 1, true);
  assert.equal(Array.isArray(deniedDiscovery.markets) && deniedDiscovery.markets.length === 1, true);
  assert.equal(rpcCalls.length, 0);

  setDiscoveryRpcAdmissionStoreForTests(createSimulatedAdmissionStore());
  process.env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW = "10000";
  process.env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW = "60000";
  process.env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT = "32";
  const gatedPublic = await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`));
  const gatedDefault = await publicSearch(request(`/api/search?q=${TOKEN}`));
  const gatedDiscovery = await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`));
  const gatedPublicBody = await body(gatedPublic);
  const gatedDefaultBody = await body(gatedDefault);
  const gatedDiscoveryBody = await body(gatedDiscovery);
  assert.equal(gatedDefault.status, 200);
  assert.equal(Array.isArray(gatedPublicBody.markets) && gatedPublicBody.markets.length === 1, true);
  assert.equal(Array.isArray(gatedDiscoveryBody.markets) && gatedDiscoveryBody.markets.length === 1, true);
  const publicIdentity = gatedPublicBody.identity as { resolution?: string; claims?: { liquidityVerified?: boolean } } | null;
  const discoveryIdentity = gatedDiscoveryBody.identity as { resolution?: string; claims?: { liquidityVerified?: boolean } } | null;
  assert.equal(publicIdentity?.resolution, "rpc_unavailable");
  assert.equal((gatedDefaultBody.identity as { resolution?: string } | null)?.resolution, "rpc_unavailable");
  assert.equal(discoveryIdentity?.resolution, "rpc_unavailable");
  assert.equal(publicIdentity?.claims?.liquidityVerified, false);
  assert.equal(discoveryIdentity?.claims?.liquidityVerified, false);
  assert.equal(rpcCalls.length > 0, true);
  assert.equal(rpcCalls.every((url) => url.startsWith("https://rpc.example.test")), true);

  delete process.env.DISCOVERY_RPC_URL;
  delete process.env.ROBINHOOD_MAINNET_RPC_URL;
  delete process.env.PAIRFI_LIVE_RPC_URL;
  delete process.env.DISCOVERY_PUBLIC_RPC_FALLBACK_APPROVED;
  delete process.env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW;
  delete process.env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW;
  delete process.env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT;
  resetDiscoveryRpcAdmissionForTests();
  rpcCalls.length = 0;
  const missingRpcPublic = await body(await publicSearch(request(`/api/search?scope=terminal&q=${TOKEN}`)));
  const missingRpcDefaultResponse = await publicSearch(request(`/api/search?q=${TOKEN}`));
  const missingRpcDefault = await body(missingRpcDefaultResponse);
  const missingRpcDiscovery = await body(await discoverySearch(request(`/api/discovery/search?q=${TOKEN}`)));
  const missingPublicIdentity = missingRpcPublic.identity as { resolution?: string; source?: string; claims?: { liquidityVerified?: boolean } } | null;
  const missingDiscoveryIdentity = missingRpcDiscovery.identity as { resolution?: string; source?: string; claims?: { liquidityVerified?: boolean } } | null;
  assert.equal(Array.isArray(missingRpcPublic.markets) && missingRpcPublic.markets.length === 1, true);
  assert.equal(Array.isArray(missingRpcDiscovery.markets) && missingRpcDiscovery.markets.length === 1, true);
  assert.equal(missingRpcDefaultResponse.status, 200);
  assert.equal(missingPublicIdentity?.resolution, "rpc_unavailable");
  assert.equal((missingRpcDefault.identity as { resolution?: string } | null)?.resolution, "rpc_unavailable");
  assert.equal(missingDiscoveryIdentity?.resolution, "rpc_unavailable");
  assert.equal(missingPublicIdentity?.source, "missing_provider");
  assert.equal(missingDiscoveryIdentity?.source, "missing_provider");
  assert.equal(missingPublicIdentity?.claims?.liquidityVerified, false);
  assert.equal(missingDiscoveryIdentity?.claims?.liquidityVerified, false);
  assert.equal(rpcCalls.length, 0);

  const missingRpcUnindexedDefault = await publicSearch(request(`/api/search?q=${UNINDEXED}`));
  const missingRpcUnindexedTerminal = await body(await publicSearch(request(`/api/search?scope=terminal&q=${UNINDEXED}`)));
  const missingRpcUnindexedDiscovery = await body(await discoverySearch(request(`/api/discovery/search?q=${UNINDEXED}`)));
  const missingRpcUnindexedDefaultBody = await body(missingRpcUnindexedDefault);
  assert.equal(missingRpcUnindexedDefault.status, 200);
  assert.equal((missingRpcUnindexedDefaultBody.identity as { resolution?: string; source?: string; claims?: { liquidityVerified?: boolean } } | null)?.resolution, "rpc_unavailable");
  assert.equal((missingRpcUnindexedDefaultBody.identity as { source?: string } | null)?.source, "missing_provider");
  assert.equal((missingRpcUnindexedTerminal.identity as { resolution?: string } | null)?.resolution, "rpc_unavailable");
  assert.equal((missingRpcUnindexedDiscovery.identity as { resolution?: string } | null)?.resolution, "rpc_unavailable");
  assert.equal((missingRpcUnindexedDefaultBody.identity as { claims?: { liquidityVerified?: boolean } } | null)?.claims?.liquidityVerified, false);
  assert.equal(rpcCalls.length, 0);

  console.log("validate-discovery-search-endpoints: both routes agree, gate respected, markets preserved");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  globalThis.fetch = originalFetch;
});
