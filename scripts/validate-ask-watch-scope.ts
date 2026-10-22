/**
 * Ask -> Watch scope regression: the Watch measurement window and research context survive serialize -> parse.
 * Pure local fixtures. No network, storage, providers or signing.
 */
import assert from "node:assert/strict";
import { INTEL_WINDOWS } from "../lib/intel/constants";
import { ASK_WATCH_DEFAULT_WINDOW, watchFromAsk, watchWindowFromAsk, type AskMarket } from "../lib/terminal/ask";
import { instructionBody, isScopeWindow, marketScope, parseMarketScope, readAttachedScope, scopeLine, withMarketScope } from "../lib/terminal/market-scope";

const passed = (name: string) => console.log(`PASS ${name}`);
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const native: AskMarket = { chainId: 46630, venueId: "pairfi-native", poolId: id(100), marketKey: `46630:pairfi-native:${id(100)}`, asset: address(1), baseToken: address(1), quoteToken: address(2), assetSide: "base", pairLabel: "ETH / USDC", marketHref: `/pairs/${id(100)}` };

// Explicit windows: every Ask window that Watch supports is kept exactly.
for (const window of INTEL_WINDOWS) {
  const scope = watchFromAsk(native, window);
  assert.ok(isScopeWindow(scope.window), `${window} produced a valid Watch window`);
  assert.equal(scope.research?.window, window, "research keeps the user-selected Ask window");
  if (isScopeWindow(window)) assert.equal(scope.window, window, `user-selected ${window} is never overridden`);
  else assert.equal(scope.window, ASK_WATCH_DEFAULT_WINDOW, `Ask-only ${window} measures the shared default`);
}
assert.equal(ASK_WATCH_DEFAULT_WINDOW, "24h");
assert.equal(marketScope({ chainId: 46630, asset: address(1), venueId: "pairfi-native", poolId: id(100), pairLabel: "ETH / USDC", href: "/pairs/x" })?.window, ASK_WATCH_DEFAULT_WINDOW, "Watch and Ask defaults agree");
assert.equal(watchWindowFromAsk("1h"), "1h");
assert.equal(watchWindowFromAsk("7d"), "24h");
passed("explicit Ask windows map to valid Watch windows without overriding supported selections");

// Missing and invalid windows are rejected by the existing Ask request contract, never turned into a scope.
for (const invalid of [undefined, null, "", "15m", "5m", "garbage", "24H"]) {
  assert.throws(() => watchFromAsk(native, invalid as never), `${String(invalid)} must be rejected`);
}
assert.throws(() => watchFromAsk({ ...native, asset: address(9) }, "6h"), "identity mismatch rejected");
passed("missing and invalid windows and identities are rejected, no bad Watch window");

// Serialize -> readback round trip including research context, for both asset sides and all windows.
for (const side of ["base", "quote"] as const) {
  for (const window of INTEL_WINDOWS) {
    const market = { ...native, assetSide: side, asset: side === "base" ? address(1) : address(2) };
    const scope = watchFromAsk(market, window);
    const line = scopeLine(scope);
    assert.match(line, new RegExp(`; window ${scope.window}; `));
    assert.doesNotMatch(line, /window undefined/);
    const text = withMarketScope("Watch volume growth.", scope);
    assert.deepEqual(parseMarketScope(text), scope, `${side}/${window} round trip`);
    assert.deepEqual(readAttachedScope(text), { present: true, scope });
    assert.equal(instructionBody(text), "Watch volume growth.");
    assert.deepEqual(parseMarketScope(withMarketScope(text, scope)), scope, "re-attaching is idempotent");
  }
}
passed("Watch scope serialize -> parse round trip keeps window and research context");

// Tampered research context is dropped while the scope itself stays usable.
const scope = watchFromAsk(native, "6h");
const tampered = withMarketScope("Watch.", scope).replace(native.marketKey.toLowerCase(), `46630:pairfi-native:${id(101)}`);
const parsed = parseMarketScope(tampered);
assert.ok(parsed && !parsed.research && parsed.window === "6h");
passed("mismatched research context is ignored, saved scope remains");
console.log("ask watch scope: ok");
