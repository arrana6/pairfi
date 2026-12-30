/** Built Next.js page smoke test. Every browser API request is intercepted with fixtures. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { researchFixture } from "./ask-trader-fixture";

async function main() {
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.argv[2] ?? "playwright");
  const port = Number(process.argv[4] ?? 4267);
  const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  let logs = "";
  server.stdout.on("data", chunk => { logs += String(chunk); }); server.stderr.on("data", chunk => { logs += String(chunk); });
  try {
    await new Promise<void>((resolve, reject) => {
      const interval = setInterval(() => { if (/Ready in/.test(logs)) { clearInterval(interval); clearTimeout(timeout); resolve(); } }, 100);
      const timeout = setTimeout(() => { clearInterval(interval); reject(new Error(`Local server did not start: ${logs}`)); }, 30_000);
      server.once("exit", () => { clearInterval(interval); clearTimeout(timeout); reject(new Error(logs)); });
    });
    const browser = await chromium.launch({ headless: true, channel: process.argv[3] });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const errors: string[] = [], requests: string[] = [];
      page.on("pageerror", (error: Error) => errors.push(error.message));
      const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`, id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
      const base = { address: address(1), symbol: "ETH", name: "Synthetic ETH", decimals: 18, totalSupply: "1000000000000000000000", logoUrl: null, description: null, website: null, x: null, telegram: null, discord: null, github: null };
      const quote = { ...base, address: address(2), symbol: "USDC", type: "STABLECOIN", priceUsd: "1", status: "ACTIVE", oracleStatus: "UNKNOWN", verificationLevel: "EXPERIMENTAL" };
      const common = { base, quote, createdAt: new Date().toISOString(), priceQuote: "2", priceUsd: "2", liquidityUsd: "1000", volume24hUsd: "100", volumeTotalUsd: "100", tradeCount: 2, buyCount: 1, sellCount: 1 };
      const native = { ...common, pairId: id(100), symbol: "ETH/USDC", status: "CREATED", hidden: false, flagged: false, flagNote: null, creator: address(3), graduatedAt: null, bondingCurve: address(4), ammPool: null, graduationKind: "none", v4: null, graduationDustBase: null, graduationDustQuote: null, curve: { totalSupply: "0", curveSupply: "0", virtualQuote0: "0", virtualToken0: "0", graduationTarget: "0", realQuoteReserve: "0", tokensSold: "0" }, marketCapUsd: null, holderCount: null, uniqueTraders: 2, lastTradeAt: null, graduationProgress: 0, change24h: null, quoteChange24h: null, relative24h: null, health: 0, trendingScore: 0, narratives: [], isPrimary: true, dataSource: "indexer", dex: null };
      const discovery = { ...common, chainId: 4663, venueId: "uniswap-v4", venueName: "Uniswap V4", marketKey: `4663:uniswap-v4:${id(101)}`, poolId: id(101), poolManager: address(7), poolAddress: null, status: "ACTIVE", change24hPct: null, trades24h: 2, metricsCoverage: "partial", currency0: address(1), currency1: address(2), feeTier: 3000, tickSpacing: 60, hooks: address(0) };
      await page.route("**/*", async (route: { request: () => { url: () => string }; continue: () => Promise<void>; abort: () => Promise<void>; fulfill: (data: { status?: number; contentType: string; body: string }) => Promise<void> }) => {
        const url = new URL(route.request().url());
        if (url.origin !== `http://127.0.0.1:${port}`) { await route.abort(); return; }
        if (!url.pathname.startsWith("/api/")) { await route.continue(); return; }
        requests.push(url.pathname + url.search);
        let body: unknown = { error: "Unavailable in local page fixture" }, status = 503;
        if (url.pathname.startsWith("/api/intel/")) { body = researchFixture(url); status = 200; }
        else if (url.pathname === `/api/markets/${id(100)}`) { body = { market: native, meta: { chainId: 46630, generatedAt: new Date().toISOString(), mode: "demo", sources: ["fixture"], warnings: [] }, sinceLaunch: null, correlation: null, health: { score: 0, factors: [] } }; status = 200; }
        else if (url.pathname === `/api/discovery/markets/4663/uniswap-v4/${id(101)}`) { body = { market: discovery, swaps: [], relatedMarkets: [] }; status = 200; }
        else if (url.pathname.endsWith("/chart") || url.pathname.endsWith("/candles")) { body = { candles: [], tradeCandles: [], history: "empty" }; status = 200; }
        else if (url.pathname.endsWith("/trades")) { body = { trades: [] }; status = 200; }
        await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      });
      for (const [name, path, chain] of [["native", `/pairs/${id(100)}`, "46630"], ["v4", `/discovery/markets/4663/uniswap-v4/${id(101)}`, "4663"]]) {
        await page.goto(`http://127.0.0.1:${port}${path}`);
        await page.getByRole("link", { name: "Ask DEXOMO about this market", exact: true }).click();
        await page.getByLabel("Question about this market").fill("overview");
        await page.getByRole("button", { name: "Ask DEXOMO", exact: true }).click();
        await page.locator('[data-ask-result="partial"]').waitFor();
        assert.match(requests.filter(p => p.startsWith("/api/intel/ask/")).at(-1)!, new RegExp(`/ask/${chain}/`));
        await page.locator("#ask-pairfi").screenshot({ path: `docs/market-terminal/evidence/ask-trader-ui/page-${name}.png` });
        console.log(`PASS [FIXTURE] Built ${name} market page → visible Ask entry → exact chain ${chain} → evidence, anonymous`);
      }
      assert.deepEqual(errors, []);
      await writeFile("docs/market-terminal/evidence/ask-trader-ui/page-smoke.json", JSON.stringify({ classification: "FIXTURE", environment: "local production build; all API requests intercepted, external requests blocked", results: ["Native page to Ask", "V4 page to Ask", "No browser exceptions"], requests }, null, 2) + "\n");
    } finally { await browser.close(); }
  } finally { server.kill("SIGTERM"); await writeFile("docs/market-terminal/evidence/ask-trader-ui/local-server.txt", logs); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
