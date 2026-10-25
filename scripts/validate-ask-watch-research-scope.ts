/**
 * Ask -> Watch research metadata vs the strict compiled-strategy scope schema.
 * Offline, no DB/network. Proves research is accepted when valid and that strictness is kept.
 */
import assert from "node:assert/strict";
import { compileStrategy } from "../lib/agents/strategy/compile";
import { validateCompiledStrategy } from "../lib/agents/strategy/schema";
import { watchFromAsk, type AskMarket } from "../lib/terminal/ask";
import { withMarketScope } from "../lib/terminal/market-scope";
import { presetDraft } from "../lib/terminal/watches";

const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const native: AskMarket = {
  chainId: 46630, venueId: "pairfi-native", poolId: id(100), marketKey: `46630:pairfi-native:${id(100)}`,
  asset: address(1), baseToken: address(1), quoteToken: address(2), assetSide: "base", pairLabel: "ETH / USDC", marketHref: "/pairs/x",
} as AskMarket;

// 1. Accept: real Ask output (base and quote sides) produces a valid Watch draft and keeps research.
let template: Record<string, unknown> | null = null;
for (const side of ["base", "quote"] as const) {
  const market = { ...native, assetSide: side, asset: side === "base" ? native.baseToken : native.quoteToken };
  const scope = watchFromAsk(market, "6h");
  assert.ok(scope.research, "watchFromAsk attaches research");
  const draft = presetDraft("volume", scope);
  assert.ok(draft.ok, `draft accepted (${side}): ${draft.ok ? "" : draft.reason}`);
  const compiled = compileStrategy({ strategyType: "MOMENTUM_SCOUT", instructions: withMarketScope("Watch volume growth.", scope) });
  assert.ok(compiled.ok, `compiled (${side}): ${compiled.ok ? "" : compiled.reason}`);
  assert.deepEqual(compiled.strategy.scope?.research, scope.research, "research survives compilation unchanged");
  template ??= compiled.strategy as unknown as Record<string, unknown>;
}
console.log("accept: valid research Watch drafts (base, quote): PASS");

// 2. Reject: malformed research, unexpected nested/outer keys, existing invalid scope data.
const base = template!;
const scope0 = base.scope as Record<string, unknown>;
const research0 = scope0.research as Record<string, unknown>;
const withScope = (scope: unknown) => ({ ...base, scope });
const withResearch = (patch: Record<string, unknown>) => withScope({ ...scope0, research: { ...research0, ...patch } });
assert.ok(validateCompiledStrategy(base).ok, "template valid");
assert.ok(validateCompiledStrategy(withScope({ ...scope0, research: undefined })).ok, "research stays optional (legacy scope)");

const rejects: [string, unknown, RegExp][] = [
  ["research.window not an intel window", withResearch({ window: "15m" }), /^scope\.research\.window: /],
  ["research.baseToken malformed", withResearch({ baseToken: "0x123" }), /^scope\.research\.baseToken: /],
  ["research.quoteToken non-string", withResearch({ quoteToken: 7 }), /^scope\.research\.quoteToken: /],
  ["research.assetSide invalid", withResearch({ assetSide: "both" }), /^scope\.research\.assetSide: /],
  ["research.marketKey empty", withResearch({ marketKey: "" }), /^scope\.research\.marketKey: /],
  ["research.marketKey other market", withResearch({ marketKey: `46630:pairfi-native:${id(101)}` }), /^scope\.research\.marketKey: Research market does not match/],
  ["research asset side mismatch", withResearch({ assetSide: "quote" }), /^scope\.research\.assetSide: Research asset side does not match/],
  ["research missing field", withScope({ ...scope0, research: { ...research0, window: undefined } }), /^scope\.research\.window: /],
  ["research unexpected nested key", withResearch({ extra: "x" }), /^scope\.research: Unrecognized key/],
  ["research not an object", withScope({ ...scope0, research: "x" }), /^scope\.research: /],
  ["scope unexpected outer key", withScope({ ...scope0, extra: 1 }), /^scope: Unrecognized key/],
  ["scope invalid window", withScope({ ...scope0, window: "7d" }), /^scope\.window: /],
  ["scope uppercase asset", withScope({ ...scope0, asset: `0x${"A".repeat(40)}` }), /^scope\.asset: /],
  ["scope missing href", withScope({ ...scope0, href: undefined }), /^scope\.href: /],
  ["scope bad chainId", withScope({ ...scope0, chainId: 0 }), /^scope\.chainId: /],
];
for (const [name, input, reason] of rejects) {
  const result = validateCompiledStrategy(input);
  assert.equal(result.ok, false, `${name} must be rejected`);
  if (!result.ok) assert.match(result.reason, reason, `${name}: ${result.reason}`);
}
console.log(`reject: ${rejects.length} malformed research / unexpected key / invalid scope cases: PASS`);
console.log("validate:ask-watch-research-scope: ok");
