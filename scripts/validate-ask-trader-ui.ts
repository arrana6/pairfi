/** Synthetic browser/contract fixtures. Fully intercepted; no listening service, DB, auth, or transactions. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, writeFile, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve as pathResolve } from "node:path";
import { researchFixture } from "./ask-trader-fixture";
import { askRequest, questionForWindow, readResearch, researchUrl, safeEvidenceUrl, watchFromAsk, type AskMarket } from "@/lib/terminal/ask";
import { parseMarketScope, withMarketScope } from "@/lib/terminal/market-scope";
import { presetDraft } from "@/lib/terminal/watches";

async function main() {
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("tsx"))("esbuild");
// Accept an installed Playwright package path; no package installation or browser download.
const { chromium } = require(process.argv[2] ?? "playwright");
const output = pathResolve(process.argv[4] ?? "docs/market-terminal/evidence/ask-trader-ui");
await mkdir(output, { recursive: true });
const temp = await mkdtemp(join(tmpdir(), "pairfi-ask-ui-"));
const results: { test: string; classification: string; result: string }[] = [];
const passed = (test: string, classification = "FIXTURE") => { results.push({ test, classification, result: "PASS" }); console.log(`PASS [${classification}] ${test}`); };
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const native: AskMarket = { chainId: 46630, venueId: "pairfi-native", poolId: id(100), marketKey: `46630:pairfi-native:${id(100)}`, asset: address(1), baseToken: address(1), quoteToken: address(2), assetSide: "base", pairLabel: "ETH / USDC", marketHref: `/pairs/${id(100)}` };

for (const invalid of ["15m", "5m", "", "garbage"]) assert.throws(() => askRequest(native, invalid));
assert.throws(() => questionForWindow("What changed in the last 15 minutes?", "24h"));
assert.throws(() => questionForWindow("What changed in 6h?", "24h"));
assert.throws(() => questionForWindow("What changed last hour?", "24h"));
assert.throws(() => researchUrl({ ...native, venueId: "uniswap-v4", chainId: 4663, poolId: address(7), marketKey: `4663:uniswap-v4:${address(7)}` }, "1h", "overview"));
assert.equal(safeEvidenceUrl("javascript:alert(1)"), null);
assert.equal(safeEvidenceUrl("https://secret:token@fixture.invalid"), null);
passed("Invalid windows, mismatched question duration, V4 manager identity, unsafe source URLs rejected");

for (const side of ["base", "quote"] as const) {
  const market = { ...native, assetSide: side, asset: side === "base" ? address(1) : address(2) };
  const scope = watchFromAsk(market, "6h");
  assert.deepEqual(parseMarketScope(withMarketScope("Watch volume growth.", scope)), scope);
  const draft = presetDraft("volume", scope); assert.ok(draft.ok);
  if (draft.ok) assert.deepEqual(parseMarketScope(draft.draft.instructions), scope);
}
passed("Watch serialization preserves exact market, both asset sides and research window");
const fixtureUrl = new URL(researchUrl(native, "24h", "overview"), "http://fixture.invalid");
const fixture = researchFixture(fixtureUrl);
readResearch(fixture, native, "24h", "overview");
for (const wrong of [{ ...native, chainId: 4663 }, { ...native, quoteToken: address(8) }, { ...native, assetSide: "quote" as const }]) assert.throws(() => readResearch(fixture, wrong, "24h", "overview"));
assert.throws(() => readResearch(fixture, native, "1h", "overview"));
passed("Wrong response chain, base/quote identity, side and window cannot render");

const publicBundle = await build({ entryPoints: ["components/terminal/ask-panel.tsx"], bundle: true, platform: "browser", write: false, metafile: true, jsx: "automatic" });
const publicGraph = Object.keys(publicBundle.metafile.inputs).join("\n");
assert.doesNotMatch(publicGraph, /prisma|\/pg\/|api-client|api-proxy|remote-report|\/providers\/|\/loader|\/db\./i);
assert.doesNotMatch(publicBundle.outputFiles[0].text, /process\.env\.(?:PAIRFI_.*TOKEN|DATABASE_URL)|Bearer\s|postgresql:\/\//);
passed("Ask browser import graph excludes DB access and service credential transport", "STATIC / CODE REVIEW");
const compiled = await build({ entryPoints: ["scripts/fixtures-ask-trader-ui.tsx"], bundle: true, platform: "browser", outfile: join(temp, "app.js"), jsx: "automatic", plugins: [{ name: "fixture-boundaries", setup(builder: { onResolve: (filter: { filter: RegExp }, callback: (args: { path: string }) => unknown) => void; onLoad: (filter: { filter: RegExp; namespace: string }, callback: (args: { path: string }) => unknown) => void }) {
  builder.onResolve({ filter: /^(next\/link|@\/components\/wallet\/session|@\/lib\/agents\/definitions\/actions)$/ }, args => ({ path: args.path, namespace: "fixture" }));
  builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", resolveDir: process.cwd(), contents: args.path === "next/link" ? 'import React from "react"; export default function Link(props) { return <a {...props}/> }' : args.path.endsWith("/session") ? 'export function useWalletSession() { return { ready:true, authenticated:globalThis.fixtureSignedIn, busy:false, login:()=>{} }; }' : 'export async function createAgentAction(draft) { globalThis.fixtureSaves = [...(globalThis.fixtureSaves || []), draft]; return { ok: false, error: "Fixture captured Save; no Agent created." }; }' }));
} }] });
void compiled;
const postcssRequire = createRequire(require.resolve("@tailwindcss/postcss"));
const postcss = postcssRequire("postcss"), tailwind = require("@tailwindcss/postcss");
const css = await postcss([tailwind({ base: process.cwd() })]).process(await readFile("app/globals.css", "utf8"), { from: pathResolve("app/globals.css") });
await writeFile(join(temp, "app.css"), css.css);
let failure = 0, mode = "partial", delay = 0, malformed = false;
const calls: { path: string; headers: Record<string, string | string[] | undefined> }[] = [];
const origin = "http://ask.fixture.invalid";
// Only the synthetic, fully intercepted fixture origin may be served. Pinned before any page action.
const allowedOrigins = new Set<string>([origin]);
assert.deepEqual([...allowedOrigins], [origin], "Ask fixture allowlist must contain only the synthetic fixture origin");
assert.ok(new URL(origin).hostname.endsWith(".invalid"), "Ask fixture origin must use the reserved .invalid TLD");
// Exact same-origin method+pathname set observed from this fixture run (no wildcards/prefixes). Query strings
// vary per market/window and are not part of the key; the existing per-call assertions check them.
const expectedFixtureRequests = new Set<string>([
  "GET /", "GET /app.js", "GET /app.css",
  `GET /api/intel/ask/46630/${address(1)}`, `GET /api/intel/ask/46630/${address(2)}`,
  `GET /api/intel/ask/4663/${address(1)}`, `GET /api/intel/ask/4663/${address(2)}`,
  `GET /api/intel/dyor/4663/${address(2)}`,
  `GET /api/intelligence/1/${address(1)}`, `GET /api/intelligence/4663/${address(1)}`, `GET /api/intelligence/46630/${address(1)}`,
]);
assert.deepEqual([...expectedFixtureRequests].sort(), [
  "GET /", "GET /api/intel/ask/4663/0x0000000000000000000000000000000000000001", "GET /api/intel/ask/4663/0x0000000000000000000000000000000000000002",
  "GET /api/intel/ask/46630/0x0000000000000000000000000000000000000001", "GET /api/intel/ask/46630/0x0000000000000000000000000000000000000002",
  "GET /api/intel/dyor/4663/0x0000000000000000000000000000000000000002", "GET /api/intelligence/1/0x0000000000000000000000000000000000000001",
  "GET /api/intelligence/4663/0x0000000000000000000000000000000000000001", "GET /api/intelligence/46630/0x0000000000000000000000000000000000000001",
  "GET /app.css", "GET /app.js",
], "Ask fixture same-origin path set must stay pinned to the observed fixture requests");
const browser = await chromium.launch({ headless: true, channel: process.argv[3] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const consoleErrors: string[] = [];
const forbiddenRequests: string[] = [];
const unexpectedFixtureRequests: string[] = [];
page.on("pageerror", (error: Error) => consoleErrors.push(error.message));
await page.route("**/*", async (route: { request: () => { url: () => string; method: () => string; headers: () => Record<string, string> }; abort: () => Promise<void>; fulfill: (data: { status?: number; contentType: string; body: string | Buffer }) => Promise<void> }) => {
  const url = new URL(route.request().url());
  if (!allowedOrigins.has(url.origin)) {
    forbiddenRequests.push(url.href);
    await appendFile(process.env.PAIRFI_GATE_DENIAL_LOG || join(output, "network-denials.txt"), `Script: validate-ask-trader-ui.ts\nForbidden browser request: ${url.href}\n`);
    await route.abort(); return;
  }
  const requestKey = `${route.request().method()} ${url.pathname}`;
  if (!expectedFixtureRequests.has(requestKey)) {
    unexpectedFixtureRequests.push(`${route.request().method()} ${url.href}`);
    await route.abort(); return;
  }
  if (url.pathname === "/app.js" || url.pathname === "/app.css") {
    await route.fulfill({ contentType: url.pathname.endsWith(".js") ? "text/javascript" : "text/css", body: await readFile(join(temp, url.pathname.slice(1))) }); return;
  }
  if (url.pathname.startsWith("/api/intelligence/")) { await route.fulfill({ contentType: "application/json", body: "{}" }); return; }
  if (url.pathname.startsWith("/api/intel/")) {
    calls.push({ path: url.pathname + url.search, headers: route.request().headers() });
    const status = failure, payload = malformed ? "invalid-json" : JSON.stringify(researchFixture(url, mode));
    if (delay) await new Promise<void>(resolve => setTimeout(resolve, delay).unref());
    // Aborted requests may finish after a market switch or browser shutdown.
    await route.fulfill({ status: status || 200, contentType: "application/json", body: status ? JSON.stringify({ error: "upstream detail must not appear" }) : payload }).catch(() => undefined);
    return;
  }
  await route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="en" class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>DEXOMO Ask fixture</title><link rel="stylesheet" href="/app.css"></head><body style="font-family:Arial,sans-serif"><div id="root"></div><script src="/app.js"></script></body></html>' });
});
async function ask(text = "overview") { await page.getByLabel("Question about this market").fill(text); await page.getByRole("button", { name: "Ask DEXOMO", exact: true }).click(); }
async function ready() { await page.locator('[data-ask-result="partial"]').waitFor(); }
async function reset() { failure = 0; mode = "partial"; delay = 0; malformed = false; await page.goto(origin); }
try {
  await reset();
  assert.equal(await page.locator('[data-personal-access="required"]').count(), 1);
  await page.getByRole("button", { name: "Why is this moving?", exact: true }).click();
  assert.equal(calls.length, 0);
  assert.equal(await page.getByLabel("Question about this market").inputValue(), "Why is this moving?");
  await ask(); await ready();
  assert.match(calls.at(-1)!.path, /ask\/46630\//); assert.match(calls.at(-1)!.path, /venue=pairfi-native/);
  assert.equal(calls.at(-1)!.headers.authorization, undefined); assert.equal(calls.at(-1)!.headers.cookie, undefined);
  passed("Exact Native market + anonymous public Ask + examples do not auto-submit");
  await page.getByLabel("Fixture market").selectOption("v2"); await ask(); await ready();
  assert.match(calls.at(-1)!.path, /ask\/4663\//); assert.match(calls.at(-1)!.path, /venue=uniswap-v2/);
  passed("Exact V2 and same asset address on 4663 vs 46630 remain distinct");
  await page.getByLabel("Fixture market").selectOption("v4"); await ask(); await ready();
  assert.match(calls.at(-1)!.path, new RegExp(`poolId=${id(101)}`));
  passed("Exact V4 uses bytes32 pool ID");
  await page.getByLabel("Analyze asset side").selectOption("quote"); assert.equal(await page.locator("[data-ask-result]").count(), 0); await ask(); await ready();
  assert.match(calls.at(-1)!.path, new RegExp(`/${address(2)}\\?`));
  await page.getByRole("button", { name: "Open DYOR", exact: true }).click(); await page.getByRole("heading", { name: "DYOR · exact market" }).waitFor();
  assert.match(calls.at(-1)!.path, new RegExp(`dyor/4663/${address(2)}`)); assert.match(calls.at(-1)!.path, /venue=uniswap-v4/);
  await page.getByText("volumeUsd: unavailable", { exact: false }).waitFor();
  passed("Quote-side asset and exact DYOR handoff; unknown metric stays unavailable");
  await reset(); delay = 600;
  await ask(); await page.getByText("Checking evidence for", { exact: false }).waitFor();
  await page.waitForTimeout(60); await page.getByLabel("Fixture market").selectOption("v2");
  await page.waitForTimeout(800);
  assert.equal(await page.locator("[data-ask-result]").count(), 0);
  delay = 0; await ask(); await ready();
  assert.ok(!(await page.locator("[data-ask-result]").innerText()).includes("Synthetic 46630"));
  passed("Market switch cancels/discards in-flight response before new header");
  delay = 600; await ask(); await page.waitForTimeout(60); await page.getByLabel("Research window").selectOption("6h"); await page.waitForTimeout(800);
  assert.equal(await page.locator("[data-ask-result]").count(), 0); delay = 0;
  await ask("What changed in 15m?"); await page.getByRole("heading", { name: "Invalid request (400)" }).waitFor();
  passed("Window switch invalidates request; unsupported 15m visibly rejected");
  await reset(); delay = 600; await ask(); await page.waitForTimeout(60);
  await page.getByLabel("Analyze asset side").selectOption("quote"); await page.waitForTimeout(800);
  assert.equal(await page.locator("[data-ask-result]").count(), 0); delay = 0; await ask(); await ready();
  assert.match(calls.at(-1)!.path, new RegExp(`/${address(2)}\\?`));
  passed("Asset-side switch discards in-flight base response and requests exact quote asset");
  await reset(); await ask(); await ready();
  await page.getByText("Partial evidence · status=partial.", { exact: false }).waitFor();
  await page.getByText("Wallet evidence unavailable", { exact: true }).first().waitFor();
  passed("Partial evidence and unavailable sources stay visible");
  mode = "stale"; await ask(); await ready(); await page.getByText("Stale evidence:", { exact: false }).waitFor();
  passed("Stale source timestamps visibly warn");
  mode = "contradiction"; await ask("What evidence contradicts the trend?"); await ready();
  assert.match(await page.locator('[data-ask-result]').innerText(), /Snapshot and history disagree/);
  assert.match(await page.locator('[data-ask-result]').innerText(), /cause is unknown/);
  passed("Contradictions and unknown cause are not hidden");
  for (const [status, title] of [[400, "Invalid request"], [404, "Market absent"], [409, "Market selection required"], [422, "Unsupported chain or venue"], [502, "Evidence contract failure"], [503, "Evidence unavailable"]] as const) {
    failure = status; await ask(); await page.getByRole("heading", { name: `${title} (${status})` }).waitFor();
    assert.ok(!(await page.locator('[data-ask-error]').innerText()).includes("upstream detail"));
    if (status === 409) await page.getByRole("link", { name: "Select a market in Terminal" }).waitFor();
    passed(`HTTP ${status}: ${title}`);
  }
  failure = 0; await page.getByRole("button", { name: "Retry question", exact: true }).click(); await ready(); passed("Retry recovers with unchanged market/question/window");
  await page.getByLabel("Fixture market").selectOption("unsupported"); const beforeUnsupported = calls.length; await ask();
  await page.getByRole("heading", { name: "Unsupported chain or venue (422)" }).waitFor(); assert.equal(calls.length, beforeUnsupported);
  passed("Unsupported chain fails before network, without remapping");
  await reset(); delay = 20_000; await ask(); await page.getByRole("heading", { name: "Request timed out" }).waitFor({ timeout: 18_000 });
  delay = 0; await page.getByRole("button", { name: "Retry question", exact: true }).click(); await ready(); passed("Bounded timeout and retry recovery");
  malformed = true; await ask(); await page.getByRole("heading", { name: "Evidence contract failure (502)" }).waitFor(); malformed = false; passed("Malformed response cannot render as answer");
  await reset(); await page.getByLabel("Question about this market").fill("overview"); await page.getByLabel("Question about this market").press("Enter"); await ready();
  assert.equal(await page.locator('[data-ask-result]').evaluate((el: HTMLElement) => el.parentElement === document.activeElement), true);
  assert.equal(await page.getByRole("button", { name: "Ask DEXOMO", exact: true }).getAttribute("type"), "submit");
  passed("Keyboard submit, input label, loading status, and outcome focus");
  await page.getByLabel("Analyze asset side").selectOption("quote"); await page.getByLabel("Research window").selectOption("6h");
  await page.getByRole("button", { name: "Create Watch", exact: true }).click(); await page.locator('[data-watch-handoff]').waitFor();
  assert.match(await page.locator('[data-watch-handoff]').innerText(), /quote asset/); assert.match(await page.locator('[data-watch-handoff]').innerText(), /6h/);
  assert.equal(await page.evaluate(() => (globalThis as unknown as { fixtureSaves?: unknown[] }).fixtureSaves?.length ?? 0), 0);
  await page.getByRole("button", { name: "Fixture sign in", exact: true }).click();
  await page.getByRole("button", { name: "Review Watch Volume", exact: true }).click(); await page.locator('[data-watch-review]').waitFor();
  assert.equal(await page.evaluate(() => (globalThis as unknown as { fixtureSaves?: unknown[] }).fixtureSaves?.length ?? 0), 0);
  await page.getByRole("button", { name: "Save Watch", exact: true }).click();
  const saved = await page.evaluate(() => (globalThis as unknown as { fixtureSaves: { instructions: string }[] }).fixtureSaves);
  assert.equal(saved.length, 1); const scope = parseMarketScope(saved[0].instructions)!;
  assert.equal(scope.asset, address(2)); assert.equal(scope.research?.window, "6h"); assert.equal(scope.poolId, id(100));
  passed("Create Watch retains context through sign-in and requires review then explicit Save (stubbed)");
  await reset(); await page.getByLabel("Fixture market").selectOption("v4"); mode = "contradiction"; await ask(); await ready();
  await page.getByText("Inspect exact market identity", { exact: true }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('#ask-pairfi').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: join(output, "mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: join(output, "desktop.png"), fullPage: true });
  passed("Mobile 375px: long pool IDs, evidence URLs, prose, and errors do not overflow");
  mode = "long"; await ask(); await ready();
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 812 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  }
  failure = 503; await ask(); await page.getByRole("heading", { name: "Evidence unavailable (503)" }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.locator("#ask-pairfi").screenshot({ path: join(output, "mobile-error.png") });
  await page.getByLabel("Question about this market").fill("first line"); await page.getByLabel("Question about this market").press("Shift+Enter");
  assert.equal(await page.getByLabel("Question about this market").inputValue(), "first line\n");
  for (const call of calls) { assert.equal(call.headers.authorization, undefined); assert.equal(call.headers.cookie, undefined); }
  passed("Mobile 320/375px long answers and errors; Shift+Enter; all requests omit credentials");
  assert.deepEqual(consoleErrors, []); passed("Browser runtime has no uncaught errors");
  assert.deepEqual(forbiddenRequests, [], "No request may escape the synthetic Ask fixture");
  assert.deepEqual(unexpectedFixtureRequests, [], `Same-origin Ask fixture requests must match the pinned method+path set; unexpected: ${unexpectedFixtureRequests.join(", ")}`);
  await writeFile(join(output, "validation.json"), JSON.stringify({ environment: "local Chromium; all requests intercepted; no listening service; synthetic fixtures; stubbed sign-in/save only", live: 0, historicalReplay: 0, results, requests: calls.map(call => call.path) }, null, 2) + "\n");
} finally { await browser.close(); await rm(temp, { recursive: true, force: true }); }
console.log(`${results.length} validation groups passed; no hosted acceptance claimed.`);

}
void main().catch(error => { console.error(error); process.exitCode = 1; });
