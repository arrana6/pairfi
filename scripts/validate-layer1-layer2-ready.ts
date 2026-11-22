/**
 * Layer 1 → Layer 2 readiness: MarketRef identity, Discovery hrefs, IntelligenceSlot contract,
 * private-results handoff links, and market-command Discovery attachment normalisation.
 *
 * Deterministic. No database, no network. Kills:
 *   - Discovery markets linking to `/pairs/`
 *   - 4663 marketHref containing native-only paths
 *   - MarketRef with poolManager inside marketKey
 *   - malformed poolId accepted by marketRefFrom / parseMarketKey
 *
 * Run: node --import tsx scripts/validate-layer1-layer2-ready.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resultHandoff } from "../lib/agents/definitions/private-results";
import { IntelligenceSlot, INTELLIGENCE_SLOT_ID } from "../components/terminal/intelligence-slot";
import {
  DISCOVERY_CHAIN_ID,
  NATIVE_CHAIN_ID,
  discoveryMarketHref,
  discoveryMarketHrefFrom,
  isDiscoveryMarketHref,
  isDiscoveryMarketRef,
  isNativeOnlyPath,
  marketHrefFromIdentity,
  marketKeyOf,
  marketLinks,
  marketRefFrom,
  parseMarketKey,
} from "../lib/terminal/market-ref";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative: string) => readFileSync(path.join(ROOT, relative), "utf8");

let checks = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    checks += 1;
  } catch (error) {
    console.error(`FAIL  ${name}`);
    throw error;
  }
}

const V2_POOL = `0x${"11".repeat(20)}`;
const V4_POOL = `0x${"22".repeat(32)}`;
const BASE = `0x${"ab".repeat(20)}`;
const QUOTE = `0x${"cd".repeat(20)}`;
const POOL_MANAGER = `0x${"ef".repeat(20)}`;
const DISCOVERY_KEY = `${DISCOVERY_CHAIN_ID}:uniswap-v2:${V2_POOL}`;
const DISCOVERY_HREF = `/discovery/markets/${DISCOVERY_CHAIN_ID}/uniswap-v2/${V2_POOL}`;

function main() {
  check("marketRefFrom accepts V2 and V4 pool ids", () => {
    const v2 = marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: V2_POOL });
    const v4 = marketRefFrom({
      chainId: DISCOVERY_CHAIN_ID,
      venueId: "Uniswap-V4",
      poolId: V4_POOL.toUpperCase(),
      poolManager: POOL_MANAGER,
    });
    assert.ok(v2);
    assert.equal(v2.marketKey, DISCOVERY_KEY);
    assert.equal(v2.poolManager, undefined);
    assert.ok(v4);
    assert.equal(v4.venueId, "uniswap-v4");
    assert.equal(v4.poolId, V4_POOL);
    assert.equal(v4.poolManager, POOL_MANAGER);
    assert.equal(v4.marketKey, marketKeyOf(DISCOVERY_CHAIN_ID, "uniswap-v4", V4_POOL));
    assert.equal(v4.marketKey.includes(POOL_MANAGER), false);
    assert.equal(v4.marketKey.split(":").length, 3);
  });

  check("KILL: malformed poolId rejected", () => {
    const bad = [
      marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: "0xabc" }),
      marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: "not-hex" }),
      marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: `0x${"1".repeat(39)}` }),
      marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: `0x${"1".repeat(41)}` }),
      marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: `0x${"1".repeat(63)}` }),
      marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: "" }),
      parseMarketKey("4663:uniswap-v2:nope"),
      parseMarketKey(""),
      discoveryMarketHrefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: "0xzz" }),
    ];
    for (const value of bad) assert.equal(value, null);
  });

  check("KILL: poolManager must never enter marketKey", () => {
    const withManager = marketRefFrom({
      chainId: DISCOVERY_CHAIN_ID,
      venueId: "uniswap-v4",
      poolId: V4_POOL,
      poolManager: POOL_MANAGER,
    });
    assert.ok(withManager);
    assert.equal(withManager.marketKey.split(":").length, 3);
    assert.doesNotMatch(withManager.marketKey, /0xef/);
    // Four-segment keys (smuggled poolManager) are refused.
    assert.equal(parseMarketKey(`${DISCOVERY_CHAIN_ID}:uniswap-v4:${V4_POOL}:${POOL_MANAGER}`), null);
    assert.equal(parseMarketKey(`${DISCOVERY_CHAIN_ID}:uniswap-v4:${V4_POOL}:${POOL_MANAGER.slice(2)}`), null);
    const href = discoveryMarketHref(withManager!);
    assert.equal(href.includes(POOL_MANAGER), false);
    assert.equal(href.split("/").length, 6);
  });

  check("discovery href helpers are exact Discovery paths", () => {
    const ref = marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: V2_POOL });
    assert.ok(ref);
    assert.equal(discoveryMarketHref(ref), DISCOVERY_HREF);
    assert.equal(discoveryMarketHrefFrom(DISCOVERY_KEY), DISCOVERY_HREF);
    assert.equal(isDiscoveryMarketHref(DISCOVERY_HREF), true);
    assert.equal(isDiscoveryMarketHref(`/pairs/${V2_POOL}`), false);
    assert.equal(isDiscoveryMarketRef(ref), true);
    const links = marketLinks(ref, BASE);
    assert.equal(links.marketHref, DISCOVERY_HREF);
    assert.equal(links.researchHref, `/discovery/assets/${BASE}`);
    assert.equal(links.walletsHref, `/discovery/assets/${BASE}/graph`);
  });

  check("KILL: Discovery must never resolve to /pairs/ or native-only paths", () => {
    const fromKey = marketHrefFromIdentity({ pairId: DISCOVERY_KEY, baseToken: BASE });
    assert.equal(fromKey, DISCOVERY_HREF);
    assert.equal(isNativeOnlyPath(fromKey), false);
    assert.doesNotMatch(fromKey ?? "", /\/pairs\//);
    assert.doesNotMatch(fromKey ?? "", /\/tokens\//);

    const handoff = resultHandoff({
      id: "sug-discovery",
      kind: "suggestion",
      baseToken: BASE,
      quoteAsset: QUOTE,
      pairId: DISCOVERY_KEY,
    });
    assert.equal(handoff.marketHref, DISCOVERY_HREF);
    assert.equal(isNativeOnlyPath(handoff.marketHref), false);
    assert.doesNotMatch(handoff.marketHref ?? "", /\/pairs\//);
    assert.doesNotMatch(handoff.marketHref ?? "", /\/tokens\//);

    const fromEvidence = resultHandoff({
      id: "sug-evidence",
      kind: "suggestion",
      baseToken: BASE,
      quoteAsset: QUOTE,
      pairId: null,
      evidence: { marketKey: `${DISCOVERY_CHAIN_ID}:uniswap-v4:${V4_POOL}` },
    });
    assert.equal(fromEvidence.marketHref, `/discovery/markets/${DISCOVERY_CHAIN_ID}/uniswap-v4/${V4_POOL}`);
    assert.doesNotMatch(fromEvidence.marketHref ?? "", /\/pairs\//);

    const nested = resultHandoff({
      id: "sug-nested",
      kind: "proposal",
      baseToken: BASE,
      quoteAsset: QUOTE,
      pairId: null,
      evidence: { signals: [{ evidence: { marketKey: DISCOVERY_KEY } }] },
    });
    assert.equal(nested.marketHref, DISCOVERY_HREF);

    // Regression: prior defect fell back to /tokens/:address when Discovery key failed MARKET_ID.
    assert.notEqual(handoff.marketHref, `/tokens/${BASE}`);
    assert.notEqual(fromEvidence.marketHref, `/tokens/${BASE}`);
  });

  check("KILL: 4663 marketHref must not contain native-only paths", () => {
    const ref = marketRefFrom({
      chainId: DISCOVERY_CHAIN_ID,
      venueId: "uniswap-v2",
      poolId: V2_POOL,
      poolManager: POOL_MANAGER,
    });
    assert.ok(ref);
    const links = marketLinks(ref, BASE);
    assert.equal(links.marketHref, DISCOVERY_HREF);
    assert.equal(isNativeOnlyPath(links.marketHref), false);
    assert.equal(isNativeOnlyPath(`/pairs/${V2_POOL}`), true);
    assert.equal(isNativeOnlyPath(`/tokens/${BASE}`), true);
    assert.equal(isNativeOnlyPath("/launches/x"), true);
    assert.equal(isNativeOnlyPath("/portfolio"), true);
    for (const prefix of ["/pairs/", "/tokens/", "/launches/", "/portfolio"]) {
      assert.equal(links.marketHref.includes(prefix), false);
    }
    // market-command must normalise Discovery attachments (source contract).
    const command = read("components/terminal/market-command.tsx");
    assert.match(command, /discoveryMarketAttachment/);
    assert.match(command, /IntelligenceSlot/);
    assert.match(command, /isNativeOnlyPath/);
    assert.match(command, /marketLinks/);
    // Source-level: owned modules must not hardcode Discovery → /pairs/
    const handoffSource = read("lib/agents/definitions/private-results.ts");
    assert.match(handoffSource, /marketHrefFromIdentity/);
    assert.match(handoffSource, /DISCOVERY_CHAIN_ID/);
    // The old unconditional `/pairs/${pairId}` assignment must be gone from resultHandoff.
    assert.doesNotMatch(handoffSource, /marketHref:\s*pairId\s*\?\s*`\/pairs\/\$\{pairId\}`/);
  });

  check("native pair handoff still uses /pairs/:id", () => {
    const handoff = resultHandoff({
      id: "sug-native",
      kind: "suggestion",
      baseToken: BASE,
      quoteAsset: QUOTE,
      pairId: "pairabc",
    });
    assert.equal(handoff.marketHref, "/pairs/pairabc");
    const nativeKey = marketHrefFromIdentity({
      pairId: `${NATIVE_CHAIN_ID}:pairfi-native:${V4_POOL}`,
      baseToken: BASE,
    });
    assert.equal(nativeKey, `/pairs/${V4_POOL}`);
  });

  check("IntelligenceSlot landmark + windows/freshness contract", () => {
    const ref = marketRefFrom({ chainId: DISCOVERY_CHAIN_ID, venueId: "uniswap-v2", poolId: V2_POOL })!;
    const empty = renderToStaticMarkup(h(IntelligenceSlot, { market: ref }));
    assert.match(empty, new RegExp(`id="${INTELLIGENCE_SLOT_ID}"`));
    assert.match(empty, /aria-label="Market intelligence"/);
    assert.match(empty, /data-slot="market-intelligence"/);
    assert.match(empty, new RegExp(`data-market-key="${DISCOVERY_KEY}"`));
    assert.match(empty, /data-windows="absent"/);
    assert.match(empty, /data-freshness="absent"/);

    const unavailable = {
      start: "2026-01-01T00:00:00.000Z",
      end: "2026-01-01T00:05:00.000Z",
      coverage: "unavailable" as const,
      asOf: null,
      coveredFrom: null,
      trades: null,
      buys: null,
      sells: null,
      volumeQuote: null,
      volumeUsd: null,
      priceChangePct: null,
      priceBasis: null,
      reason: "fixture",
      volumeUsdReason: null,
      priceChangeReason: null,
    };
    const windows = {
      m5: unavailable,
      h1: { ...unavailable, end: "2026-01-01T01:00:00.000Z" },
    };
    const freshness = { lastSwapAt: null, metricsAsOf: null, generatedAt: "2026-01-01T01:00:00.000Z" };
    const filled = renderToStaticMarkup(
      h(IntelligenceSlot, { market: ref, windows, freshness }, h("p", null, "Ask PairFi")),
    );
    assert.match(filled, /data-windows="present"/);
    assert.match(filled, /data-freshness="present"/);
    assert.match(filled, /Ask PairFi/);
  });

  check("extension points doc exists and names required agents", () => {
    const doc = read("docs/market-terminal/LAYER2_EXTENSION_POINTS.md");
    for (const name of ["Ask PairFi", "New Launch Hunter", "Momentum Scout", "Whale Watcher", "RWA Scout", "Pair Hunter", "Custom agents"]) {
      assert.match(doc, new RegExp(name));
    }
    assert.match(doc, /IntelligenceSlot/);
    assert.match(doc, /MarketRef/);
    assert.match(doc, /Do not open/);
  });

  check("hunter panels mount under IntelligenceSlot contract without Discovery DB", () => {
    const hunters = read("components/terminal/hunter-panels.tsx");
    assert.match(hunters, /data-hunter-panels/);
    assert.match(hunters, /new-launch-hunter/);
    assert.match(hunters, /whale-watcher/);
    assert.match(hunters, /momentum-scout/);
    assert.match(hunters, /rwa-scout/);
    assert.match(hunters, /pair-hunter/);
    assert.match(hunters, /discoveryMarketHref/);
    assert.doesNotMatch(hunters, /@\/lib\/discovery\/db/);
    assert.doesNotMatch(hunters, /from ["']@\/lib\/db["']/);
    const experience = read("components/terminal/market-experience.tsx");
    assert.match(experience, /HunterPanels/);
  });

  check("workspace coverage badge stays scoped and does not invent V3 USD liquidity", () => {
    const src = read("components/terminal/market-workspace.tsx");
    assert.match(src, /FreshnessPill/);
    assert.match(src, /screenerCoverageNote\(windows\)/);
    assert.match(src, /V3_LIQUIDITY_USD_LABEL|USD not indexed/);
    assert.match(src, /windows=\{windows\}/);
    assert.match(src, /freshness=\{freshness\}/);
    assert.doesNotMatch(src, /full-chain coverage of|entire chain|local Discovery database/);
  });

  check("owned sources stay free of Discovery DB imports", () => {
    for (const relative of [
      "lib/terminal/market-ref.ts",
      "components/terminal/intelligence-slot.tsx",
      "components/terminal/market-command.tsx",
      "components/terminal/hunter-panels.tsx",
      "components/terminal/market-experience.tsx",
    ]) {
      const source = read(relative);
      assert.doesNotMatch(source, /@\/lib\/discovery\/db/);
      assert.doesNotMatch(source, /from ["']@\/lib\/db["']/);
      assert.doesNotMatch(source, /prisma/i);
    }
    assert.doesNotMatch(read("lib/terminal/market-ref.ts"), /from ["']react["']/);
  });

  console.log(`validate-layer1-layer2-ready: ${checks} checks passed`);
}

main();
