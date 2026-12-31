/**
 * DYOR Phase 1 — Research Passport validator.
 * Offline, deterministic fixtures only: no network, no database, no paid provider, no model.
 * Run: npm run -s validate:dyor-research-passport
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { buildResearchPassport, compareToMinimum, recencyOf, researchPassportSchema, PASSPORT_EXPLORERS, RESEARCH_PASSPORT_VERSION } from "@/lib/intel/research-passport";
import { createReportCache, reportCacheKey, reportCacheOptionsFromEnv } from "@/lib/intel/report-cache";
import { parseReportRequest, ReportError, validateHostedDyorReport, type HostedDyorReport } from "@/lib/intel/report-contract";
import { assertNoInvestmentAdvice } from "@/lib/intel/policy";
import { agentsHostPolicy, isAllowedAgentsHost, FUNDING_DEMO_HOST } from "@/lib/agents/live/allowed-hosts";
import { memoryRateCounter, setPublicRateLimitForTests } from "@/lib/http/public-rate-limit";
import { buildHostedDyorReport } from "@/lib/agents/live/dyor/report";
import * as dyorRoute from "@/app/api/intel/dyor/[chainId]/[address]/route";
import { handleAgentsRequest } from "./agents/server";
import { discoveryHistoricalReport, nativeMarketReport, TOKEN, METRICS_AS_OF, LAST_SWAP_AT, RETRIEVED_AT, V3_POOL, NATIVE_PAIR, TX1 } from "./fixtures/research-passport/reports";

const BEARER = "fixture-research-passport-bearer-0123456789abcdef";
const savedEnv = { ...process.env };
const originalFetch = globalThis.fetch;
const fetchCalls: string[] = [];
let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) { await fn(); passed += 1; console.log(`PASS ${name}`); }
const strings = (v: unknown, out: string[] = []): string[] => { if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach(x => strings(x, out)); else if (v && typeof v === "object") Object.values(v).forEach(x => strings(x, out)); return out; };
const keys = (v: unknown, out: string[] = []): string[] => { if (Array.isArray(v)) v.forEach(x => keys(x, out)); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); keys(x, out); } return out; };
const discoveryRequest = (external = true) => parseReportRequest("4663", TOKEN, new URLSearchParams(external ? {} : { external: "0" }));
const nativeRequest = () => parseReportRequest("46630", TOKEN, new URLSearchParams({ marketKey: `46630:pairfi-native:${NATIVE_PAIR}`, external: "0" }));

function agentsFetch(body: unknown, status = 200): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    fetchCalls.push(url);
    if (!url.startsWith("https://agents.passport.invalid/")) throw new Error(`unexpected network call ${url}`);
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}
async function routeGet(chain: string, address: string, query: string) {
  const res = await dyorRoute.GET(new Request(`https://${FUNDING_DEMO_HOST}/api/intel/dyor/${chain}/${address}?${query}`), { params: Promise.resolve({ chainId: chain, address }) });
  return { status: res.status, headers: res.headers, body: await res.json() as Record<string, unknown> };
}
const serverReq = (url: string, headers: Record<string, string>) => ({ method: "GET", url, headers } as unknown as IncomingMessage);

async function main() {
  for (const key of Object.keys(process.env)) if (/^(PAIRFI_|REDIS_URL|TRANSFER_DATABASE_URL|AGENTS_DATABASE_URL|DATABASE_URL|CMC_API_KEY|X_BEARER_TOKEN|VERCEL)/.test(key)) delete process.env[key];
  globalThis.fetch = (async (input: string | URL | Request) => { fetchCalls.push(String(input instanceof Request ? input.url : input)); throw new Error("network disabled in tests"); }) as typeof fetch;
  setPublicRateLimitForTests({ limit: 1000, counter: memoryRateCounter(new Map()) });

  const discovery = validateHostedDyorReport(discoveryHistoricalReport(), discoveryRequest());
  const native = validateHostedDyorReport(nativeMarketReport(), nativeRequest());
  const passport = buildResearchPassport(discovery);
  const nativePassport = buildResearchPassport(native);

  await test("Fixtures satisfy the existing ask-v1 contract and the passport schema", () => {
    researchPassportSchema.parse(passport); researchPassportSchema.parse(nativePassport);
    assert.equal(passport.schemaVersion, RESEARCH_PASSPORT_VERSION);
    assert.equal(passport.basedOn.schemaVersion, "ask-v1");
    assert.equal(passport.basedOn.retrievedAt, RETRIEVED_AT);
    assert.equal(passport.method.kind, "deterministic-evidence-rules");
  });

  await test("Known historical market: labelled historical with API timestamps, never live", () => {
    assert.equal(passport.recency.label, "historical");
    assert.equal(passport.recency.latestObservationAt, METRICS_AS_OF); // Discovery metricsAsOf, from the source
    assert.equal(passport.recency.earliestObservationAt, "2026-11-24T08:40:00.000Z");
    assert.ok(passport.recency.ageSeconds! > 900);
    assert.match(passport.recency.note, /Historical data/);
    assert.ok(passport.riskAndUncertainty.observations.some(o => o.kind === "historical_data"));
    const v2 = passport.marketIntelligence.markets[0];
    assert.equal(v2.metrics.find(m => m.name === "current.priceUsd")!.observedAt, METRICS_AS_OF);
    assert.ok(v2.metrics.every(m => m.recency !== "recent"));
    for (const s of strings(passport)) assert.doesNotMatch(s, /\blive\b|real-time|right now/i, s);
    assert.equal(recencyOf(null, RETRIEVED_AT).label, "unknown");
    assert.equal(recencyOf("2026-12-02T14:25:00.000Z", RETRIEVED_AT).label, "recent");
    assert.equal(recencyOf("2026-12-02T14:40:00.000Z", RETRIEVED_AT).label, "unknown"); // future timestamps are never "recent"
  });

  await test("Token identity and supply: explorer-backed facts are partial, never verified", () => {
    const id = passport.tokenIdentity;
    assert.equal(id.chainId, 4663); assert.equal(id.tokenAddress, TOKEN);
    assert.equal(id.symbol.value, "FIX"); assert.equal(id.symbol.state, "partial");
    assert.equal(id.decimals.value, "18"); assert.equal(id.totalSupply.value, "1000000000000000000000000"); assert.equal(id.totalSupply.state, "partial");
    assert.deepEqual(id.totalSupply.evidenceIds, ["ev_blockscout"]);
    assert.equal(id.references[0].href, `${PASSPORT_EXPLORERS[4663]}/token/${TOKEN}`);
    assert.equal(passport.contractEvidence.verifiedSource.value, true);
    assert.ok(passport.contractEvidence.checks.every(c => c.state === "unknown"));
    const noExternal = buildResearchPassport(validateHostedDyorReport(discoveryHistoricalReport({ external: false }), discoveryRequest(false)));
    assert.equal(noExternal.tokenIdentity.totalSupply.state, "unknown"); assert.equal(noExternal.tokenIdentity.totalSupply.value, null);
    assert.equal(noExternal.tokenIdentity.symbol.state, "unverified");
    assert.ok(noExternal.riskAndUncertainty.observations.some(o => o.kind === "external_disabled"));
    assert.equal(nativePassport.tokenIdentity.totalSupply.value, "1000"); assert.deepEqual(nativePassport.tokenIdentity.totalSupply.evidenceIds, ["ev_holders"]);
  });

  await test("Missing holders: no invented census, concentration or wallet identity", () => {
    const h = passport.holderEvidence;
    assert.equal(h.holderCount.state, "unknown"); assert.equal(h.holderCount.value, null);
    assert.equal(h.concentration.state, "unknown"); assert.equal(h.sampleSize.value, null);
    assert.equal(h.walletAttribution, "not-in-scope-phase-1");
    assert.ok(passport.riskAndUncertainty.unknowns.includes("Holder concentration"));
    assert.equal(nativePassport.holderEvidence.sampleSize.value, 2); assert.equal(nativePassport.holderEvidence.concentration.state, "unknown");
    assert.ok(!JSON.stringify(nativePassport).includes("0x" + "01".repeat(20)), "holder wallets are not copied into the passport");
  });

  await test("Missing liquidity: unknown, flagged, and never passes a minimum", () => {
    const k3 = `4663:uniswap-v3:${V3_POOL}`;
    const liq = passport.marketIntelligence.markets[1].metrics.find(m => m.name === "current.liquidityUsd")!;
    assert.equal(liq.value, null); assert.equal(liq.state, "unknown");
    assert.ok(passport.riskAndUncertainty.observations.some(o => o.kind === "missing_liquidity" && o.marketKey === k3));
    assert.equal(compareToMinimum(null, 25_000), "unknown"); assert.equal(compareToMinimum(undefined, 0), "unknown"); assert.equal(compareToMinimum("", 0), "unknown");
    assert.equal(compareToMinimum("25400.5", 25_000), "meets"); assert.equal(compareToMinimum("10", 25_000), "below");
  });

  await test("Unavailable 24h metrics stay unknown with reasons", () => {
    const v2 = passport.marketIntelligence.markets[0].metrics;
    for (const n of ["current.volume24hUsd", "current.priceChange", "current.transactions"]) { const m = v2.find(x => x.name === n)!; assert.equal(m.value, null); assert.equal(m.state, "unknown"); assert.ok(m.reason); }
    assert.ok(passport.riskAndUncertainty.observations.some(o => o.kind === "unavailable_24h_metric"));
  });

  await test("Unverified price evidence is labelled, with cited evidence", () => {
    const price = passport.marketIntelligence.markets[0].metrics.find(m => m.name === "current.priceUsd")!;
    assert.equal(price.value, "0.0123"); assert.notEqual(price.state, "verified"); assert.deepEqual(price.evidenceIds, ["ev_pool_v2"]);
    const o = passport.riskAndUncertainty.observations.find(x => x.kind === "unverified_price")!; assert.deepEqual(o.evidenceIds, ["ev_pool_v2"]);
  });

  await test("Unsupported chain and invalid contract address are rejected before any upstream call", async () => {
    process.env.PAIRFI_AGENTS_API_URL = "https://agents.passport.invalid"; process.env.PAIRFI_AGENTS_API_TOKEN = BEARER;
    const before = fetchCalls.length;
    const chain = await routeGet("1", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`); assert.equal(chain.status, 422); assert.equal(chain.body.code, "UNSUPPORTED_CHAIN");
    const bad = await routeGet("4663", "0x123", `format=${RESEARCH_PASSPORT_VERSION}`); assert.equal(bad.status, 400); assert.equal(bad.body.code, "INVALID_IDENTITY");
    const dup = await routeGet("4663", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}&window=1h&window=24h`); assert.equal(dup.status, 400);
    const win = await routeGet("4663", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}&window=30d`); assert.equal(win.body.code, "INVALID_WINDOW");
    assert.equal(fetchCalls.length, before);
  });

  await test("Route serves the passport from a validated ask-v1 upstream report", async () => {
    globalThis.fetch = agentsFetch(discoveryHistoricalReport());
    const r = await routeGet("4663", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.body.schemaVersion, RESEARCH_PASSPORT_VERSION);
    assert.match(fetchCalls.at(-1)!, /format=ask-v1/); assert.doesNotMatch(fetchCalls.at(-1)!, /research-passport/);
    assert.ok(!JSON.stringify(r.body).includes(BEARER));
  });

  await test("Missing upstream service fails closed with a clear error", async () => {
    delete process.env.PAIRFI_AGENTS_API_URL;
    const r = await routeGet("4663", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`); assert.equal(r.status, 503); assert.equal(r.body.code, "AGENTS_API_NOT_CONFIGURED");
    process.env.PAIRFI_AGENTS_API_URL = "https://agents.passport.invalid";
    globalThis.fetch = (async () => { throw new Error("connection refused"); }) as typeof fetch;
    assert.equal((await routeGet("4663", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`)).body.code, "AGENTS_UNAVAILABLE");
    globalThis.fetch = agentsFetch({ error: "x", code: "SOURCE_UNAVAILABLE" }, 503);
    assert.equal((await routeGet("46630", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`)).body.code, "SOURCE_UNAVAILABLE");
    globalThis.fetch = agentsFetch({ error: "x", code: "RATE_LIMITED" }, 429);
    const limited = await routeGet("4663", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`); assert.equal(limited.status, 429); assert.equal(limited.headers.get("retry-after"), "30");
  });

  await test("Discovery 4663 vs Native 46630 separation: no cross-plane substitution", async () => {
    assert.equal(passport.subject.dataPlane, "discovery"); assert.equal(nativePassport.subject.dataPlane, "native");
    assert.match(nativePassport.subject.chainLabel, /Native 46630/);
    assert.ok(nativePassport.marketIntelligence.markets[0].links.every(l => !l.href.startsWith("/discovery")));
    globalThis.fetch = agentsFetch(discoveryHistoricalReport());
    const r = await routeGet("46630", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`); assert.equal(r.status, 502); assert.equal(r.body.code, "INVALID_REPORT");
    // Agents builder: Native requested without a Native source fails honestly and never reads Discovery.
    globalThis.fetch = (async (input: string | URL | Request) => { fetchCalls.push(String(input)); throw new Error("network disabled"); }) as typeof fetch;
    process.env.PAIRFI_DISCOVERY_API_URL = "https://discovery.passport.invalid"; process.env.PAIRFI_DISCOVERY_API_TOKEN = "d".repeat(40);
    const before = fetchCalls.length;
    await assert.rejects(buildHostedDyorReport(parseReportRequest("46630", TOKEN, new URLSearchParams({ external: "0" })), FUNDING_DEMO_HOST), (e: unknown) => e instanceof ReportError && e.code === "SOURCE_UNAVAILABLE");
    assert.ok(fetchCalls.slice(before).every(u => !u.includes("discovery.passport.invalid")));
    delete process.env.PAIRFI_DISCOVERY_API_URL; delete process.env.PAIRFI_DISCOVERY_API_TOKEN;
  });

  await test("Exact-host allowlist is configurable and fail-closed", async () => {
    assert.equal(isAllowedAgentsHost(FUNDING_DEMO_HOST, {}), false, "nothing allowed when unconfigured");
    const env = { PAIRFI_AGENTS_ALLOWED_HOSTS: `${FUNDING_DEMO_HOST},pairfi-git-preview-x-me-deb8.vercel.app` };
    assert.equal(isAllowedAgentsHost(FUNDING_DEMO_HOST, env), true);
    assert.equal(isAllowedAgentsHost("pairfi-git-preview-x-me-deb8.vercel.app", env), true);
    for (const host of ["evil.vercel.app", `x.${FUNDING_DEMO_HOST}`, `${FUNDING_DEMO_HOST}.evil.com`, "PAIRFI-FUNDING-DEMO.vercel.app", `${FUNDING_DEMO_HOST}:443`, "pairfi-other-me-deb8.vercel.app", ""]) assert.equal(isAllowedAgentsHost(host, env), false, host);
    for (const bad of ["*.vercel.app", "vercel.app", `https://${FUNDING_DEMO_HOST}`, `${FUNDING_DEMO_HOST}:443`, `${FUNDING_DEMO_HOST}/x`, "Pairfi-Funding-Demo.vercel.app", "127.0.0.1", `${FUNDING_DEMO_HOST},`, `${FUNDING_DEMO_HOST},*.vercel.app`]) {
      const policy = agentsHostPolicy({ PAIRFI_AGENTS_ALLOWED_HOSTS: bad });
      assert.equal(policy.valid, false, bad); assert.equal(isAllowedAgentsHost(FUNDING_DEMO_HOST, { PAIRFI_AGENTS_ALLOWED_HOSTS: bad }), false, bad);
    }
    assert.equal(isAllowedAgentsHost("pairfi-old-me-deb8.vercel.app", { PAIRFI_AGENTS_PREVIEW_HOST: FUNDING_DEMO_HOST }), false, "legacy team pattern is off by default");
    assert.equal(isAllowedAgentsHost("pairfi-old-me-deb8.vercel.app", { PAIRFI_AGENTS_PREVIEW_HOST: FUNDING_DEMO_HOST, PAIRFI_AGENTS_LEGACY_PREVIEW_HOSTS: "1" }), true);
    assert.equal(isAllowedAgentsHost("evil-me-deb8.vercel.app", { PAIRFI_AGENTS_LEGACY_PREVIEW_HOSTS: "1", PAIRFI_AGENTS_PREVIEW_HOST: FUNDING_DEMO_HOST }), false);
    assert.equal(isAllowedAgentsHost(FUNDING_DEMO_HOST, { PAIRFI_AGENTS_PREVIEW_HOST: FUNDING_DEMO_HOST }), true);
  });

  await test("Agents API: unauthorized host 403, authentication rejection 401, Origin 403 (order preserved)", async () => {
    const env = { PAIRFI_AGENTS_API_TOKEN: BEARER, PAIRFI_AGENTS_ALLOWED_HOSTS: FUNDING_DEMO_HOST };
    const auth = { authorization: `Bearer ${BEARER}` };
    const invalidSubject = "/api/intel/dyor/4663/0x123?format=ask-v1"; // reaches dispatch only if every gate passed
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { ...auth, "x-pairfi-preview-host": FUNDING_DEMO_HOST }), undefined, env)).status, 400);
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { ...auth, "x-pairfi-preview-host": "evil.vercel.app" }), undefined, env)).status, 403);
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { ...auth, "x-pairfi-preview-host": "pairfi-git-x-me-deb8.vercel.app" }), undefined, env)).status, 403);
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { ...auth, "x-pairfi-preview-host": FUNDING_DEMO_HOST }), undefined, { ...env, PAIRFI_AGENTS_ALLOWED_HOSTS: "*.vercel.app" })).status, 403);
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { "x-pairfi-preview-host": FUNDING_DEMO_HOST }), undefined, env)).status, 401);
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { authorization: "Bearer wrong", "x-pairfi-preview-host": FUNDING_DEMO_HOST }), undefined, env)).status, 401);
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { authorization: "Bearer short", "x-pairfi-preview-host": FUNDING_DEMO_HOST }), undefined, { ...env, PAIRFI_AGENTS_API_TOKEN: "short" })).status, 401);
    assert.equal((await handleAgentsRequest(serverReq(invalidSubject, { ...auth, origin: "https://evil.example", "x-pairfi-preview-host": FUNDING_DEMO_HOST }), undefined, env)).status, 403);
  });

  await test("Rate limiting: public route 429 with Retry-After; Agents build cap 429", async () => {
    setPublicRateLimitForTests({ limit: 2, counter: memoryRateCounter(new Map()) });
    globalThis.fetch = agentsFetch(discoveryHistoricalReport());
    const statuses = [];
    for (let i = 0; i < 3; i += 1) statuses.push(await routeGet("4663", TOKEN, `format=${RESEARCH_PASSPORT_VERSION}`));
    assert.deepEqual(statuses.map(s => s.status), [200, 200, 429]);
    assert.equal(statuses[2].body.code, "RATE_LIMITED"); assert.ok(Number(statuses[2].headers.get("retry-after")) >= 1);
    setPublicRateLimitForTests({ limit: 1000, counter: memoryRateCounter(new Map()) });
    const cache = createReportCache({ ttlMs: 0, maxInflight: 1 });
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const slow = cache.load(discoveryRequest(), async () => { await gate; return discovery; });
    await assert.rejects(cache.load(discoveryRequest(false), async () => discovery), (e: unknown) => e instanceof ReportError && e.status === 429 && e.code === "RATE_LIMITED");
    await assert.rejects(cache.limit(async () => 1), (e: unknown) => e instanceof ReportError && e.status === 429);
    release(); await slow;
    assert.equal(cache.stats().inflight, 0);
    assert.deepEqual(reportCacheOptionsFromEnv({}), { ttlMs: 0, maxInflight: 4 });
    assert.deepEqual(reportCacheOptionsFromEnv({ PAIRFI_DYOR_CACHE_TTL_MS: "999999999", PAIRFI_AGENTS_DYOR_MAX_INFLIGHT: "0" }), { ttlMs: 0, maxInflight: 4 });
    assert.deepEqual(reportCacheOptionsFromEnv({ PAIRFI_DYOR_CACHE_TTL_MS: "60000", PAIRFI_AGENTS_DYOR_MAX_INFLIGHT: "2" }), { ttlMs: 60000, maxInflight: 2 });
  });

  await test("Cache isolation: keyed by public identity, cloned, evidence-aware TTL, errors never cached", async () => {
    let clock = Date.parse("2026-12-02T15:00:00.000Z");
    const cache = createReportCache({ ttlMs: 60_000, now: () => clock });
    let builds = 0;
    const build = (r: HostedDyorReport) => async () => { builds += 1; return r; };
    const a = await cache.load(discoveryRequest(), build(discovery));
    a.tokenIdentity.symbol = "MUTATED";
    const b = await cache.load(discoveryRequest(), build(discovery));
    assert.equal(builds, 1); assert.equal(b.tokenIdentity.symbol, "FIX", "callers receive clones");
    await cache.load(discoveryRequest(false), build(discovery)); assert.equal(builds, 2, "external flag isolates");
    const windowed = parseReportRequest("4663", TOKEN, new URLSearchParams({ window: "1h" }));
    await cache.load(windowed, build(discovery)); assert.equal(builds, 3, "window isolates");
    await cache.load(nativeRequest(), build(native)); assert.equal(builds, 4, "chain/market isolates");
    assert.notEqual(reportCacheKey(discoveryRequest()), reportCacheKey(nativeRequest()));
    assert.doesNotMatch(reportCacheKey(discoveryRequest()), /usr_|owner|host|q=/);
    clock += 61_000; await cache.load(discoveryRequest(), build(discovery)); assert.equal(builds, 5, "historical evidence expires at configured TTL");
    // Recent evidence is held at most 20 s.
    const recent = structuredClone(discovery); recent.sources = recent.sources.map(s => s.id === "discovery" ? { ...s, sourceTimestamp: "2026-12-02T14:29:30.000Z" } : s);
    const recentCache = createReportCache({ ttlMs: 60_000, now: () => clock });
    assert.equal(recentCache.set("k", recent), true); clock += 21_000; assert.equal(recentCache.get("k"), null);
    const unavailable = { ...structuredClone(discovery), status: "unavailable" as const };
    assert.equal(recentCache.set("u", unavailable), false);
    let failures = 0; const failing = createReportCache({ ttlMs: 60_000, now: () => clock });
    await assert.rejects(failing.load(discoveryRequest(), async () => { failures += 1; throw new ReportError(503, "SOURCE_UNAVAILABLE"); }));
    await assert.rejects(failing.load(discoveryRequest(), async () => { failures += 1; throw new ReportError(503, "SOURCE_UNAVAILABLE"); }));
    assert.equal(failures, 2, "errors are not cached");
    const coalesce = createReportCache({ ttlMs: 0 }); let n = 0;
    await Promise.all([coalesce.load(discoveryRequest(), async () => { n += 1; await new Promise(r => setTimeout(r, 5)); return discovery; }), coalesce.load(discoveryRequest(), async () => { n += 1; return discovery; })]);
    assert.equal(n, 1, "identical concurrent builds are coalesced"); assert.equal(coalesce.stats().size, 0, "TTL 0 stores nothing");
  });

  await test("Report evidence links: every cited ID resolves; links are internal or approved explorers", () => {
    const ledgerIds = new Set(passport.evidenceLedger.entries.map(e => e.evidenceId));
    const reportIds = new Set(discovery.evidence.map(e => e.id));
    assert.equal(passport.evidenceLedger.totalEvidence, discovery.evidence.length); assert.equal(passport.evidenceLedger.truncated, false);
    const cited = (function collect(v: unknown, out: string[] = []): string[] { if (Array.isArray(v)) v.forEach(x => collect(x, out)); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "evidenceIds" && Array.isArray(x)) out.push(...x as string[]); else if (k === "evidenceId" && typeof x === "string") out.push(x); else collect(x, out); } return out; })(passport);
    assert.ok(cited.length > 5);
    for (const id of cited) { assert.ok(reportIds.has(id), id); assert.ok(ledgerIds.has(id), id); }
    const tx = passport.evidenceLedger.entries.find(e => e.reference.kind === "transaction" && e.reference.value === TX1)!;
    assert.equal(tx.reference.url, `${PASSPORT_EXPLORERS[4663]}/tx/${TX1}`); assert.equal(tx.blockNumber, "1234567"); assert.equal(tx.observedAt, LAST_SWAP_AT);
    assert.ok(tx.supports.some(s => s.includes("buy-side swap")));
    assert.equal(passport.marketIntelligence.observedSwaps[0].txHash, TX1); assert.equal(passport.marketIntelligence.observedSwaps[0].side, "buy-side");
    assert.ok(passport.evidenceLedger.sources.some(s => s.watermarks.some(w => w.blockNumber === "1234600")));
    const hrefs = strings(passport).filter(s => /^(\/|https?:)/.test(s));
    for (const h of hrefs) assert.ok((h.startsWith("/") && !h.startsWith("//")) || Object.values(PASSPORT_EXPLORERS).some(o => h.startsWith(`${o}/`)), h);
    assert.ok(nativePassport.evidenceLedger.entries.every(e => e.reference.url === null || e.reference.url.startsWith(PASSPORT_EXPLORERS[46630])));
  });

  await test("Research suggestions: prioritized, justified, safe links, no recommendations", () => {
    const s = passport.suggestedResearch;
    assert.ok(s.length >= 5);
    assert.deepEqual(s.map(x => x.priority), s.map((_, i) => i + 1));
    assert.match(s[0].question, /after the latest recorded observation/);
    for (const x of s) { assert.ok(x.whyItMatters.length > 10); assert.ok(x.basis.reason.length > 5); if (x.basis.kind === "evidence") assert.ok(x.basis.evidenceIds.length > 0, x.question); }
    assert.ok(s.some(x => x.link?.href.startsWith("/discovery/compare?keys=")));
    for (const x of s) assert.doesNotMatch(`${x.question} ${x.whyItMatters}`, /\b(buy|sell|ape|enter|exit|long|short)\b(?!-side)/i, x.question);
  });

  await test("No investment advice: policy enforced on passport and upstream text", () => {
    assertNoInvestmentAdvice(passport); assertNoInvestmentAdvice(nativePassport);
    const tainted = validateHostedDyorReport(discoveryHistoricalReport({ injectText: "This is a safe token, buy now." }), discoveryRequest());
    assert.throws(() => buildResearchPassport(tainted), /forbidden recommendation language/);
    assert.ok(!keys(passport).some(k => /riskScore|safetyScore|investmentScore|buyRecommendation|sellRecommendation/.test(k)));
  });

  await test("No trading or signing; not advertised as LLM-powered", () => {
    assert.deepEqual(passport.execution, { trading: "locked", signing: "locked" });
    assert.deepEqual(Object.keys(dyorRoute).filter(k => /^(POST|PUT|PATCH|DELETE)$/.test(k)), []);
    const text = strings(passport).join("\n");
    assert.doesNotMatch(text, /\b(sign|approve|submit) (a |the )?transaction\b|connect (your )?wallet|place (an )?order/i);
    assert.doesNotMatch(text, /\b(AI-generated|LLM-powered|GPT|large language model analy)/i);
    assert.match(passport.method.description, /No language model is used/);
    const src = readFileSync("lib/intel/research-passport.ts", "utf8");
    assert.doesNotMatch(src, /\bfetch\(|from "pg"|@prisma|openai|anthropic|writeContract|sendTransaction|signMessage/);
  });

  console.log(`${passed} checks passed; deterministic FIXTURES only. Network calls attempted outside the mocked Agents origin: ${fetchCalls.filter(u => !u.startsWith("https://agents.passport.invalid/")).length} (all refused).`);
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  setPublicRateLimitForTests(null);
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, savedEnv);
});
