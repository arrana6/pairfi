/**
 * Focused FDV gate checks (pure, no network, no database, no Next build).
 * Numeric FDV only for a verified, timestamped USD price AND a supported total supply.
 * Run: pnpm validate:fdv-gate
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  FDV_SUPPRESSED_REASON,
  FDV_UNAVAILABLE,
  decideFdv,
  readPriceProvenance,
  utcMinuteLabel,
} from "@/lib/discovery/price-provenance";
import { buildTokenMetrics, type MarketInputRow, type TokenMetric } from "@/lib/terminal/token-metrics";
import { USDG_ADDRESS } from "@/lib/discovery/constants";
import { formatUsd } from "@/lib/format";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const MIN = 60_000;
const DAY = 86_400_000;
const SUPPLY = "1234500000000000000000000"; // 1,234,500 tokens at 18 decimals
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const src = (path: string) => readFileSync(path, "utf8");

type Overrides = { provenance?: unknown; priceUsd?: string | null; priceQuote?: string | null; totalSupply?: string | null; decimals?: number | null; quote?: string };

function market(o: Overrides = {}): MarketInputRow {
  const has = (k: keyof Overrides) => Object.prototype.hasOwnProperty.call(o, k);
  return {
    venueId: "uniswap-v2", createdAt: iso(20 * DAY), createdBlock: "100", lastSwapAt: iso(MIN),
    priceQuote: has("priceQuote") ? o.priceQuote! : "0.5", priceUsd: has("priceUsd") ? o.priceUsd! : "0.5",
    liquidityUsd: null, volume24hUsd: null, tradeCount: 5, trades24h: null, buys24h: null, sells24h: null, metricsCoverage: "incomplete",
    base: { address: address(7), symbol: "TKN", decimals: has("decimals") ? o.decimals! : 18, totalSupply: has("totalSupply") ? o.totalSupply! : SUPPLY },
    quote: { address: o.quote ?? USDG_ADDRESS, symbol: "USDG" },
    ...(has("provenance") && o.provenance !== undefined ? { priceProvenance: o.provenance as MarketInputRow["priceProvenance"] } : {}),
  };
}
const fdvOf = (o: Overrides = {}): TokenMetric => buildTokenMetrics(market(o), { state: "ready", candles: [] }, NOW).fdv;
const verified = (observedAt: string | null = iso(2 * MIN)) => ({ reliability: "verified", basis: "indexed_market_state", usdBasis: "usd_peg_quote", observedAt, reasons: [] });
const suppressed = (m: TokenMetric, reason: string, label: string) => {
  assert.equal(m.status, "unavailable", `${label}: suppressed`);
  assert.equal(m.value, null, `${label}: no numeric FDV`);
  assert.equal(m.basis, reason, `${label}: reason`);
  assert.doesNotMatch(`${m.value ?? ""}${m.sub ?? ""}`, /\$|\d/, `${label}: no number leaks into value/sub`);
};

const results: { name: string; ok: boolean; error?: string }[] = [];
function test(name: string, fn: () => void) {
  try { fn(); results.push({ name, ok: true }); }
  catch (e) { results.push({ name, ok: false, error: e instanceof Error ? e.message.split("\n")[0] : String(e) }); }
}

test("F1 verified price + supported supply: numeric FDV = supply x price, labelled estimate", () => {
  const observedAt = iso(2 * MIN);
  const d = decideFdv({ provenance: readPriceProvenance(verified(observedAt)), priceUsd: "0.5", totalSupply: SUPPLY, decimals: 18 });
  assert.deepEqual(d, { show: true, supplyRaw: SUPPLY, decimals: 18, priceUsd: "0.5", observedAt });
  const m = fdvOf({ provenance: verified(observedAt) });
  assert.equal(m.status, "estimate"); assert.equal(m.value, formatUsd("617250"));
  assert.equal(m.sub, `est. · price ${utcMinuteLabel(observedAt)}`); assert.equal(m.stale, false);
  assert.doesNotMatch(m.basis, /historical/);
  assert.equal(fdvOf({ provenance: verified(observedAt), totalSupply: "2000000000", decimals: 6 }).value, formatUsd("1000"), "decimals respected");
});

test("F2 unverified price: FDV suppressed with 'price not verified'", () => {
  assert.equal(FDV_SUPPRESSED_REASON.unverified, "FDV unavailable — price not verified.");
  suppressed(fdvOf({ provenance: { reliability: "unverified", observedAt: iso(MIN), reasons: ["no_liquidity_data"] } }), FDV_SUPPRESSED_REASON.unverified, "unverified");
  assert.equal(readPriceProvenance({ reliability: "unverified", observedAt: iso(MIN) }).grade, "unverified", "classification unchanged");
});

test("F3 unreliable price: FDV suppressed", () => {
  suppressed(fdvOf({ provenance: { reliability: "unreliable", observedAt: iso(MIN), reasons: ["dust_last_swap"] } }), FDV_SUPPRESSED_REASON.unreliable, "unreliable");
});

test("F4 unavailable price: FDV suppressed", () => {
  suppressed(fdvOf({ provenance: { reliability: "unavailable", observedAt: null, reasons: ["no_usd_price"] }, priceUsd: null }), FDV_SUPPRESSED_REASON.unavailable, "unavailable");
});

test("F5 missing or unrecognised provenance: FDV suppressed", () => {
  for (const raw of [undefined, null, {}, { reliability: "certified" }, "verified"]) {
    suppressed(fdvOf({ provenance: raw }), FDV_SUPPRESSED_REASON.missing, `missing ${JSON.stringify(raw)}`);
  }
});

test("F6 missing or untrusted supply/decimals: FDV suppressed", () => {
  const p = verified();
  suppressed(fdvOf({ provenance: p, totalSupply: null }), FDV_UNAVAILABLE.supplyMissing, "supply null");
  suppressed(fdvOf({ provenance: p, totalSupply: "" }), FDV_UNAVAILABLE.supplyMissing, "supply empty");
  for (const bad of ["0", "-5", "1e24", "12.5", "0x10", "1".repeat(79)]) suppressed(fdvOf({ provenance: p, totalSupply: bad }), FDV_UNAVAILABLE.supplyUnsupported, `supply ${bad}`);
  for (const dec of [null, -1, 37, 1.5]) suppressed(fdvOf({ provenance: p, decimals: dec }), FDV_UNAVAILABLE.supplyUnsupported, `decimals ${dec}`);
});

test("F7 verified but untimestamped, no USD price, or no trusted USD rate: FDV suppressed", () => {
  suppressed(fdvOf({ provenance: verified(null) }), FDV_UNAVAILABLE.untimestamped, "no evidence time");
  suppressed(fdvOf({ provenance: { reliability: "verified", observedAt: "not-a-date" } }), FDV_UNAVAILABLE.untimestamped, "bad evidence time");
  for (const usd of [null, "0", "0.000", "-1", "abc"]) suppressed(fdvOf({ provenance: verified(), priceUsd: usd }), FDV_UNAVAILABLE.noPrice, `price ${usd}`);
  suppressed(fdvOf({ provenance: verified(), quote: address(99) }), FDV_UNAVAILABLE.noUsdRate, "quote with no USD rate");
});

test("F8 historical evidence: labelled with the evidence time (UTC), stale, never as current", () => {
  const observedAt = "2026-11-24T07:12:10.000Z";
  assert.equal(utcMinuteLabel(observedAt), "2026-11-24 07:12 UTC");
  const m = fdvOf({ provenance: verified(observedAt) });
  assert.equal(m.status, "estimate"); assert.equal(m.stale, true, "old evidence is stale");
  assert.equal(m.sub, "est. · price 2026-11-24 07:12 UTC");
  assert.match(m.basis, /evidence 2026-11-24 07:12 UTC, historical, not live/);
  assert.ok(!m.sub!.includes(utcMinuteLabel(new Date(NOW).toISOString())), "not stamped with now");
  const fresh = fdvOf({ provenance: verified(iso(5 * MIN)) });
  assert.equal(fresh.stale, false); assert.doesNotMatch(fresh.basis, /historical/);
});

test("F9 no fabricated FDV: matrix + no fallback price + single FDV source in UI", () => {
  const grades = [verified(), verified(null), { reliability: "unverified", observedAt: iso(MIN) }, { reliability: "unreliable", observedAt: iso(MIN) }, { reliability: "unavailable", observedAt: null }, undefined];
  const supplies: [string | null, number | null][] = [[SUPPLY, 18], [null, 18], [SUPPLY, null], ["0", 18]];
  let shown = 0;
  for (const [gi, g] of grades.entries()) for (const [si, [s, d]] of supplies.entries()) {
    const m = fdvOf({ provenance: g, totalSupply: s, decimals: d });
    if (m.value != null) { shown++; assert.ok(gi === 0 && si === 0, `FDV only for verified+timestamped+supply (got g${gi} s${si})`); }
  }
  assert.equal(shown, 1, "exactly one combination shows FDV");
  suppressed(fdvOf({ provenance: verified(), priceUsd: null, priceQuote: "0.5" }), FDV_UNAVAILABLE.noPrice, "quote price is not a USD fallback");
  const ws = src("components/terminal/market-workspace.tsx");
  assert.match(ws, /model\.fdv\.status !== "unavailable" && model\.fdv\.value \?/, "workspace FDV comes from the gated model");
  assert.match(ws, /data-fdv="suppressed"[^>]*>\{model\.fdv\.basis\}/, "workspace shows the suppression reason");
  assert.doesNotMatch(ws, /mulPrice\(supply/, "no second FDV computation");
  assert.doesNotMatch(ws, /fdvSupported/);
  const ribbon = src("components/terminal/token-metric-ribbon.tsx");
  assert.match(ribbon, /<Tile metric=\{model\.fdv\} \/>/);
});

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.name}${r.error ? ` — ${r.error}` : ""}`);
console.log(`${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exitCode = 1;
