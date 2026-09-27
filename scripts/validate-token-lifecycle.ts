/**
 * Token lifecycle / indexing invariants. No new token deploys.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  INDEXING_WAIT_MESSAGE,
  launchMarketCanResolveStandaloneToken,
  normalizeTokenAddress,
  resolveTokenIndexingGate,
  tokenAddressesMatch,
  tokenLookupUserMessage,
  upsertLaunchedToken,
} from "@/lib/indexer/launched-token";
import { prisma } from "@/lib/db";

const ROOT = process.cwd();
const TARGET = "0x7C4f7a54A8B60Fa31FAe2363aAda7DE3b3e00030";
const TARGET_LOWER = "0x7c4f7a54a8b60fa31fae2363aada7de3b3e00030";

function read(rel: string) {
  return readFileSync(join(ROOT, rel), "utf8");
}

function testNormalizeAndStandaloneToken() {
  // E. mixed-case token address resolves
  assert.equal(normalizeTokenAddress(TARGET), TARGET_LOWER);
  assert.equal(tokenAddressesMatch(TARGET, TARGET_LOWER), true);
  assert.equal(tokenAddressesMatch(TARGET, "0x0000000000000000000000000000000000000001"), false);

  // A/F. token created before pair exists can still resolve
  const standalone = { address: TARGET_LOWER };
  assert.equal(launchMarketCanResolveStandaloneToken(standalone, 0), true);
  assert.equal(launchMarketCanResolveStandaloneToken(null, 0), false);

  // G. delayed indexing UX is not a permanent "No record found"
  assert.equal(resolveTokenIndexingGate({ loading: true, tokenFound: false, knownOnchain: true }), "LOADING");
  assert.equal(resolveTokenIndexingGate({ loading: false, tokenFound: false, knownOnchain: true }), "INDEXING");
  assert.equal(resolveTokenIndexingGate({ loading: false, tokenFound: true, knownOnchain: true }), "READY");
  assert.equal(tokenLookupUserMessage("INDEXING"), INDEXING_WAIT_MESSAGE);
  assert.notEqual(tokenLookupUserMessage("INDEXING"), "No record found");
}

function testSourceDiscoveryAndAdmin() {
  const tokensApi = read("app/api/tokens/route.ts");
  const tokensPage = read("app/(public)/tokens/page.tsx");
  const tokenDetail = read("app/(public)/tokens/[address]/page.tsx");
  const launchApi = read("app/api/launch/token/[address]/route.ts");
  const adminAssets = read("app/api/admin/assets/route.ts");
  const adminPage = read("app/admin/assets/page.tsx");
  const wizard = read("components/launch-wizard.tsx");
  const handlers = read("indexer/handlers.ts");
  const service = read("lib/data/service.ts");

  // B. created token appears in token discovery (no pair required)
  assert.match(tokensApi, /prisma\.token\.findMany/);
  assert.doesNotMatch(tokensApi, /pairs:\s*\{\s*some/);
  assert.match(tokensPage, /useTokens/);

  // C. Admin Assets lists launched tokens
  assert.match(adminAssets, /launchedTokens/);
  assert.match(adminPage, /Launched PairFi tokens/);

  // D. Launch Market can resolve standalone token address
  assert.match(launchApi, /serviceLaunchToken/);
  assert.match(service, /pairCount/);
  assert.match(wizard, /\/api\/launch\/token\//);
  assert.match(wizard, /searchParams.get\("token"\)/);

  // F. no Pair row required for token lookup
  assert.match(service, /normalizeTokenAddress\(address\)/);
  assert.doesNotMatch(service.slice(service.indexOf("export async function serviceToken")), /if \(!token\.pairs\.length\)/);

  // G. indexing wait copy
  assert.match(wizard, /INDEXING_WAIT_MESSAGE/);
  assert.match(wizard, /@\/lib\/indexer\/token-lookup/);
  assert.doesNotMatch(wizard, /No record found/);
  assert.match(tokenDetail, /INDEXING_WAIT_MESSAGE/);
  assert.match(service, /q\.trim\(\)\.toLowerCase\(\)/);

  // J. existing pair-backed tokens still work
  assert.match(service, /token\.pairs\.map/);
  assert.match(handlers, /eventName === "PairCreated"/);
  assert.match(handlers, /upsertLaunchedToken/);
  assert.match(handlers, /updateMany\(\{ where: \{ address: quote \}/);
}

async function testIdempotentUpsert() {
  const first = await upsertLaunchedToken({
    address: TARGET,
    name: "test",
    symbol: "TEST",
    totalSupply: "1000000000000000000000000000",
    creator: "0x253e0a8A2D02B50c1F3B370350c4D290a266D5f3",
    createdAt: new Date("2026-09-17T17:56:07.808Z"),
    txHash: "0x2a47f511a07f18000d88dc2a5d975ba0fa84cb38d21e4b2132689871489c45df",
    blockNumber: 120888162n,
  }, { fromEvent: true });
  const second = await upsertLaunchedToken({
    address: TARGET_LOWER,
    name: "test",
    symbol: "TEST",
    totalSupply: "1000000000000000000000000000",
    creator: "0x253e0a8A2D02B50c1F3B370350c4D290a266D5f3",
    createdAt: new Date("2026-09-17T17:56:07.808Z"),
    txHash: "0x2a47f511a07f18000d88dc2a5d975ba0fa84cb38d21e4b2132689871489c45df",
    blockNumber: 120888162n,
  }, { fromEvent: true });
  const rows = await prisma.token.findMany({ where: { address: TARGET_LOWER } });
  assert.equal(rows.length, 1);
  assert.equal(second.created, false);
  if (first.created) {
    assert.equal(rows[0]?.symbol, "TEST");
  }
}

async function main() {
  testNormalizeAndStandaloneToken();
  testSourceDiscoveryAndAdmin();
  await testIdempotentUpsert();
  console.log("validate-token-lifecycle: PASS");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
