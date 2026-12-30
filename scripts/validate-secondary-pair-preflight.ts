import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planSecondaryPairCreation, type CreationCall, type CreationContracts } from "../lib/agents/live/builder/creation-plan";
import { evaluatePreflight, type ChainSnapshot } from "../lib/agents/live/builder/preflight";

const base = "0x1111111111111111111111111111111111111111";
const usdg = "0x3333333333333333333333333333333333333333";
const creator = "0x4444444444444444444444444444444444444444";
const otherQuote = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const minSeed = "50000000000000000000000000";
const fee = "1000000";

function contracts(overrides: Partial<CreationContracts> = {}): CreationContracts {
  return {
    factory: "0x5555555555555555555555555555555555555555",
    pairRegistry: "0x6666666666666666666666666666666666666666",
    assetRegistry: "0x7777777777777777777777777777777777777777",
    tokenFactory: "0x8888888888888888888888888888888888888888",
    oracleAdapter: "0x9999999999999999999999999999999999999999",
    baseToken: base,
    quoteAsset: usdg,
    ...overrides,
  };
}

function snapshot(overrides: Partial<ChainSnapshot> = {}): ChainSnapshot {
  return {
    chainId: 46630,
    expectedChainId: 46630,
    baseToken: base,
    quoteAsset: usdg,
    caller: creator,
    pairFiNative: true,
    indexedToken: true,
    creator,
    primaryRead: "ok",
    primaryPairId: "0xabc",
    primaryStatus: "GRADUATED",
    primaryGraduationRequired: true,
    quoteStatus: "ACTIVE",
    quoteOracleHealthy: true,
    duplicatePair: false,
    callerIsCreator: true,
    callerIsAssetManager: false,
    callerIsSuperAdmin: false,
    totalSupply: "1000000000000000000000000000",
    minSeed,
    seedBps: 500,
    tokenBalance: "60000000000000000000000000",
    activationFee: fee,
    feeBalance: "2000000",
    secondaryGraduationTarget: "424242",
    simulationPrepared: true,
    simulationError: null,
    agentSignerRequested: false,
    previewState: "ready",
    previewQuote: usdg,
    previewSeed: minSeed,
    chosenSeed: minSeed,
    ...overrides,
  };
}

function plan(overrides: Partial<ChainSnapshot> = {}, allowances?: { base?: string | null; fee?: string | null }, contractOverrides?: Partial<CreationContracts>) {
  const next = snapshot(overrides);
  return planSecondaryPairCreation({
    snapshot: next,
    contracts: contracts({ baseToken: next.baseToken, quoteAsset: next.quoteAsset, ...contractOverrides }),
    baseAllowance: allowances && "base" in allowances ? (allowances.base ?? null) : next.tokenBalance,
    feeAllowance: allowances && "fee" in allowances ? (allowances.fee ?? null) : next.feeBalance,
  });
}

function state(id: string, report: { checks: { id: string; state: string }[] }) {
  return report.checks.find((check) => check.id === id)?.state;
}

function launchOf(calls: CreationCall[]) {
  const launch = calls.find((call) => call.kind === "launch");
  assert.ok(launch && launch.kind === "launch");
  return launch;
}

const pairBuilder = evaluatePreflight(snapshot({ previewState: undefined, previewQuote: undefined, previewSeed: undefined, contractsReady: undefined, chosenSeed: undefined }));
assert.equal(pairBuilder.eligible, true);
assert.equal(pairBuilder.checks.some((check) => check.id === "quote-preview" || check.id === "contracts" || check.id === "chosen-seed"), false);

const feeUnavailable = plan({ activationFee: null, feeBalance: null }, { base: "0", fee: "0" });
assert.equal(state("activation-fee", feeUnavailable.report), "unavailable");
assert.equal(feeUnavailable.canCreate, false);
assert.equal(feeUnavailable.approval, "withheld");
assert.deepEqual(feeUnavailable.calls, []);

const feeZero = plan({ activationFee: "0", feeBalance: null }, { fee: null });
assert.equal(state("activation-fee", feeZero.report), "pass");
assert.equal(state("fee-balance", feeZero.report), "pass");
assert.match(feeZero.report.checks.find((check) => check.id === "activation-fee")?.detail ?? "", /is 0 quote base units/);
assert.equal(feeZero.canCreate, true);
assert.equal(feeZero.approval, "sufficient");
assert.equal(feeZero.calls.length, 1);
assert.equal(launchOf(feeZero.calls).activationFee, "0");
assert.equal(feeZero.calls.some((call) => call.kind === "approve-quote"), false);

const insufficientBase = plan({ tokenBalance: "1" }, { base: "0", fee: "0" });
assert.equal(state("token-balance", insufficientBase.report), "fail");
assert.equal(insufficientBase.approval, "withheld");
assert.deepEqual(insufficientBase.calls, []);

const insufficientQuote = plan({ feeBalance: "1" }, { base: "0", fee: "0" });
assert.equal(state("fee-balance", insufficientQuote.report), "fail");
assert.match(insufficientQuote.report.checks.find((check) => check.id === "fee-balance")?.detail ?? "", /insufficient/);
assert.equal(insufficientQuote.approval, "withheld");
assert.deepEqual(insufficientQuote.calls, []);

const wrongChain = plan({ chainId: 1 }, { base: "0", fee: "0" });
assert.equal(state("chain", wrongChain.report), "fail");
assert.equal(wrongChain.canCreate, false);
assert.equal(wrongChain.approval, "withheld");
assert.deepEqual(wrongChain.calls, []);
assert.equal(wrongChain.chainSwitch?.targetChainId, 46630);
assert.match(wrongChain.chainSwitch?.guidance ?? "", /Switch it to chain 46630/);

const ineligible = plan({ callerIsCreator: false, callerIsAssetManager: false, callerIsSuperAdmin: false }, { base: "0", fee: "0" });
assert.equal(state("caller-eligible", ineligible.report), "fail");
assert.equal(ineligible.approval, "withheld");
assert.deepEqual(ineligible.calls, []);

const stale = plan({ previewState: "stale", previewQuote: otherQuote, previewSeed: minSeed }, { base: "0", fee: "0" });
assert.equal(state("quote-preview", stale.report), "fail");
assert.match(stale.report.checks.find((check) => check.id === "quote-preview")?.detail ?? "", /stale/);
assert.equal(stale.approval, "withheld");
assert.deepEqual(stale.calls, []);

const staleBinding = plan({ previewState: "ready", previewQuote: otherQuote, previewSeed: minSeed }, { base: "0", fee: "0" });
assert.equal(state("quote-preview", staleBinding.report), "fail");
assert.equal(staleBinding.calls.length, 0);

const failedPreview = plan({ previewState: "failed", secondaryGraduationTarget: null, previewQuote: null, previewSeed: null }, { base: "0", fee: "0" });
assert.equal(state("quote-preview", failedPreview.report), "fail");
assert.match(failedPreview.report.checks.find((check) => check.id === "quote-preview")?.detail ?? "", /failed/);
assert.equal(failedPreview.approval, "withheld");
assert.deepEqual(failedPreview.calls, []);

const approvalRequired = plan({}, { base: "0", fee: "0" });
assert.equal(approvalRequired.report.eligible, true);
assert.equal(approvalRequired.canCreate, true);
assert.equal(approvalRequired.approval, "required");
assert.deepEqual(
  approvalRequired.calls.map((call) => call.kind),
  ["approve-base", "approve-quote", "launch"],
);
assert.equal(launchOf(approvalRequired.calls).activationFee, fee);
assert.equal(launchOf(approvalRequired.calls).seedAmount, minSeed);
assert.equal(launchOf(approvalRequired.calls).baseToken, base);
assert.equal(launchOf(approvalRequired.calls).quoteAsset, usdg);

const approvalSufficient = plan({}, { base: minSeed, fee });
assert.equal(approvalSufficient.report.eligible, true);
assert.equal(approvalSufficient.canCreate, true);
assert.equal(approvalSufficient.approval, "sufficient");
assert.deepEqual(approvalSufficient.calls.map((call) => call.kind), ["launch"]);
assert.equal(launchOf(approvalSufficient.calls).activationFee, fee);

const complete = approvalSufficient;
for (const id of ["activation-fee", "seed-requirement", "quote-preview", "caller-eligible", "token-balance", "fee-balance", "chain", "contracts", "chosen-seed", "secondary-target", "simulation"]) {
  assert.equal(state(id, complete.report), "pass", id);
}
assert.deepEqual(complete.report.blocking, []);
assert.equal(complete.chainSwitch, null);
assert.equal(launchOf(complete.calls).seedAmount, minSeed);

const unreadAllowance = plan({}, { base: null, fee: null });
assert.equal(unreadAllowance.report.eligible, true);
assert.equal(unreadAllowance.approval, "withheld");
assert.deepEqual(unreadAllowance.calls, []);

const zeroFactory = plan({}, { base: "0", fee: "0" }, { factory: "0x0000000000000000000000000000000000000000" });
assert.equal(state("contracts", zeroFactory.report), "fail");
assert.deepEqual(zeroFactory.calls, []);

const panel = readFileSync(new URL("../components/add-pair-panel.tsx", import.meta.url), "utf8");
const hook = readFileSync(new URL("../hooks/use-secondary-pair-creation.ts", import.meta.url), "utf8");
const planner = readFileSync(new URL("../lib/agents/live/builder/creation-plan.ts", import.meta.url), "utf8");
const preflight = readFileSync(new URL("../lib/agents/live/builder/preflight.ts", import.meta.url), "utf8");
const tokenPage = readFileSync(new URL("../app/(public)/tokens/[address]/page.tsx", import.meta.url), "utf8");
const adminMarkets = readFileSync(new URL("../app/admin/markets/page.tsx", import.meta.url), "utf8");
assert.match(panel, /useSecondaryPairCreation/);
assert.match(hook, /planSecondaryPairCreation/);
assert.match(planner, /evaluatePreflight\(/);
assert.match(preflight, /export function evaluatePreflight/);
assert.doesNotMatch(panel, /\?\? 0n/);
assert.doesNotMatch(hook, /\?\? 0n/);
assert.doesNotMatch(planner, /\?\? 0n|activationFee \?\? "0"/);
assert.match(panel, /switchChain\(/);
assert.match(panel, /data-chain-action="switch"/);
assert.match(panel, /Create secondary pair/);
assert.match(panel, /functionName: "launchSecondaryPair"/);
assert.match(panel, /if \(!plan\.canCreate/);
assert.doesNotMatch(panel, /wrongChain \? `Switch to/);
assert.match(tokenPage, /indexedToken/);
// The admin markets page only renders AddPairPanel for an indexed token, so it must pass indexedToken as true:
// exactly one panel, imported from the shared component, with a bare `indexedToken` (or `indexedToken={true}`) prop.
assert.match(adminMarkets, /^import \{ AddPairPanel \} from "@\/components\/add-pair-panel";$/m);
const adminPanels = adminMarkets.match(/<AddPairPanel\b[\s\S]*?\/>/g) ?? [];
assert.equal(adminPanels.length, 1, "admin markets page renders exactly one AddPairPanel");
assert.equal((adminPanels[0].match(/\bindexedToken\b/g) ?? []).length, 1, "admin AddPairPanel sets indexedToken exactly once");
assert.match(adminPanels[0], /^\s*indexedToken(?:=\{true\})?\s*$/m, "admin AddPairPanel passes indexedToken as true");
assert.match(hook, /quoteSecondaryActivationFee/);
assert.match(hook, /minSecondarySeedAmount/);
assert.match(hook, /previewCurveForSupply/);
assert.match(hook, /creatorOf/);
assert.match(hook, /balanceOf/);
assert.match(hook, /primaryPairOf/);
assert.match(hook, /pairIdFor/);

console.log("secondary pair preflight: ok");
