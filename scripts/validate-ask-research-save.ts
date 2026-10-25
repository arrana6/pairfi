/**
 * Save-time research validation (option A). In-memory store only; no DB, network or signing.
 * Create/update reject research context the tolerant parser would silently drop.
 * Stored agents keep the tolerant parse at execution time.
 */
import assert from "node:assert/strict";
import { createAgentOwnerId } from "../lib/agents/definitions/owner-id";
import { createAgent, requestAgentRun, updateAgent } from "../lib/agents/definitions/service";
import { createMemoryAgentDefinitionStore } from "../lib/agents/definitions/store";
import { strategyDefinitionFromRecord } from "../lib/agents/strategy/from-definition";
import { watchFromAsk, type AskMarket } from "../lib/terminal/ask";
import { parseMarketScope, withMarketScope, type MarketScope } from "../lib/terminal/market-scope";
import { presetDraft } from "../lib/terminal/watches";

const now = new Date("2026-10-25T06:00:00.000Z");
const OWNER = createAgentOwnerId();
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const native = {
  chainId: 46630, venueId: "pairfi-native", poolId: id(100), marketKey: `46630:pairfi-native:${id(100)}`,
  asset: address(1), baseToken: address(1), quoteToken: address(2), assetSide: "base", pairLabel: "ETH / USDC", marketHref: "/pairs/x",
} as AskMarket;

const scope = watchFromAsk(native, "6h");
const draft = presetDraft("volume", scope);
assert.ok(draft.ok, "Ask draft is valid");
const base = draft.draft;
const body = "Watch volume growth.";
const researchLine = (value: unknown) => `Research context: ${typeof value === "string" ? value : JSON.stringify(value)}`;
const withResearchLine = (line: string) => base.instructions.split("\n").map((item) => (item.startsWith("Research context: ") ? line : item)).join("\n");
const save = (instructions: string, name = "Research save", store = createMemoryAgentDefinitionStore()) =>
  createAgent(store, { ...base, name, instructions, ownerId: OWNER, ownerWallet: null }, { now, id: name.replace(/\W+/g, "-") });

async function main() {
  // Save path: accepted cases.
  const noResearchScope: MarketScope = { ...scope };
  delete noResearchScope.research;
  const plain = await save(withMarketScope(base.instructions, noResearchScope), "No research");
  assert.equal(parseMarketScope(plain.instructions)?.research, undefined, "no research accepted");
  const matching = await save(base.instructions, "Matching research");
  assert.deepEqual(parseMarketScope(matching.instructions)?.research, scope.research, "matching research preserved");
  const mixedPool = `0x${"aB".repeat(32)}`;
  const mixedScope = { ...scope, poolId: mixedPool, research: { ...scope.research!, marketKey: `46630:pairfi-native:${mixedPool}` } };
  const mixed = await save(withMarketScope(body, mixedScope), "Mixed same market");
  assert.deepEqual(parseMarketScope(mixed.instructions)?.research, mixedScope.research, "mixed-case same-market research preserved");
  console.log("save accept: no research, matching research, mixed-case same market: PASS");

  // Save path: rejected cases (each would otherwise be silently dropped by the tolerant parser).
  const r = scope.research!;
  const rejects: [string, string, RegExp][] = [
    ["other-market key", withResearchLine(researchLine({ ...r, marketKey: `46630:pairfi-native:${id(101)}` })), /Research context does not match the attached market/],
    ["case-only key", withMarketScope(body, { ...mixedScope, research: { ...mixedScope.research, marketKey: mixedScope.research.marketKey.toLowerCase() } }), /Research context does not match the attached market/],
    ["malformed JSON", withResearchLine("Research context: {not json"), /Research context is not valid JSON/],
    ["non-object JSON", withResearchLine(researchLine("[1]")), /Research context must be an object/],
    ["malformed baseToken", withResearchLine(researchLine({ ...r, baseToken: "0x123" })), /Research context does not match the attached market/],
    ["malformed window", withResearchLine(researchLine({ ...r, window: "15m" })), /Research context does not match the attached market/],
    ["malformed assetSide", withResearchLine(researchLine({ ...r, assetSide: "both" })), /Research context does not match the attached market/],
    ["asset side mismatch", withResearchLine(researchLine({ ...r, assetSide: "quote" })), /Research context does not match the attached market/],
    ["nested extra key", withResearchLine(researchLine({ ...r, extra: 1 })), /Research context has unexpected or missing fields/],
    ["missing field", withResearchLine(researchLine({ ...r, window: undefined })), /Research context has unexpected or missing fields/],
    ["duplicate research line", `${base.instructions}\n${researchLine(r)}`, /Research context must appear only once/],
    ["indented research line", withResearchLine(`  ${researchLine(r)}`), /Research context line is not in the saved format/],
    ["research without attachment", `${researchLine(r)}\n${body}`, /Research context requires an attached market/],
  ];
  for (const [name, instructions, reason] of rejects) {
    await assert.rejects(save(instructions, `Reject ${name}`), reason, `${name} must be rejected on create`);
  }
  console.log(`save reject (create): ${rejects.length} malformed / mismatched research cases: PASS`);

  // Update path uses the same check and leaves the stored record unchanged.
  const store = createMemoryAgentDefinitionStore();
  const saved = await save(base.instructions, "Update target", store);
  const mismatched = withResearchLine(researchLine({ ...r, marketKey: `46630:pairfi-native:${id(101)}` }));
  await assert.rejects(
    updateAgent(store, OWNER, saved.id, { ...base, name: "Update target", instructions: mismatched, ownerWallet: null }, { now }),
    /Research context does not match the attached market/,
    "mismatched research must be rejected on update",
  );
  const [after] = await store.listDefinitions(OWNER);
  assert.equal(after.instructions, base.instructions, "rejected update leaves the stored record unchanged");
  console.log("save reject (update): mismatched research, record unchanged: PASS");

  // Execution path: a stored definition with mismatched research (saved before this check) still runs, without research.
  const legacy = { ...saved, id: "legacy-mismatch", instructions: mismatched };
  assert.ok(parseMarketScope(mismatched), "tolerant parser still returns the scope");
  assert.equal(parseMarketScope(mismatched)?.research, undefined, "tolerant parser still drops mismatched research");
  let definition!: ReturnType<typeof strategyDefinitionFromRecord>;
  assert.doesNotThrow(() => {
    definition = strategyDefinitionFromRecord(legacy);
  }, "stored agent with mismatched research must still compile under tolerant runtime");
  assert.ok(definition.compiled.scope, "stored agent keeps its market scope at execution");
  assert.equal(definition.compiled.scope?.research, undefined, "stored agent runs without research context");
  assert.equal(definition.compiled.scope?.poolId, scope.poolId);
  await store.insertDefinition(legacy);
  let run!: Awaited<ReturnType<typeof requestAgentRun>>;
  await assert.doesNotReject(async () => {
    run = await requestAgentRun(store, OWNER, legacy.id, now);
  }, "stored agent with mismatched research must still run under tolerant runtime");
  assert.equal(run.agentId, legacy.id, "stored agent with mismatched research can still be run");
  console.log("execution: stored agent with mismatched research compiles and runs without research: PASS");
  console.log("validate:ask-research-save: ok");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
