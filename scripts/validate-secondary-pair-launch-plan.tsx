/**
 * Mounted regression for AddPairPanel launch(): the Secondary Pair creation plan must describe exactly
 * this launch (base token, quote asset, seed, activation fee) or launch() refuses, and approval steps
 * are sent only when the plan lists them.
 *
 * Test-only. jsdom + @testing-library/react with node:test module mocks. Plans come from the real
 * planSecondaryPairCreation. tx.run is a counting mock: nothing is signed, there is no wallet, RPC or network.
 * The unlocked cases use the documented off-host local mode (no hosted lock env, config.previewLockTrading
 * false). The hosted lock and the config preview lock are each asserted to block launch.
 */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import type { ChainSnapshot } from "../lib/agents/live/builder/preflight";
import type { CreationContracts, SecondaryCreationPlan } from "../lib/agents/live/builder/creation-plan";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
const g = globalThis as unknown as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
g.HTMLElement = dom.window.HTMLElement;
g.IS_REACT_ACT_ENVIRONMENT = true;
for (const k of ["VERCEL", "NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK", "PAIRFI_PREVIEW_LOCK_TRADING", "NEXT_PUBLIC_PREVIEW_LOCK_TRADING"]) delete process.env[k];
process.env.NEXT_PUBLIC_CHAIN_ID = "46630";
process.env.NEXT_PUBLIC_FACTORY_ADDRESS = "0x5555555555555555555555555555555555555555";
process.env.NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS = "0x7777777777777777777777777777777777777777";
process.env.NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS = "0x6666666666666666666666666666666666666666";

const root = join(import.meta.dirname, "..");
const url = (p: string) => pathToFileURL(join(root, p)).href;

const BASE = "0x1111111111111111111111111111111111111111";
const USDG = "0x3333333333333333333333333333333333333333";
const OTHER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const CREATOR = "0x4444444444444444444444444444444444444444";
const MIN = 50_000_000n * 10n ** 18n;
const FEE = 1_000_000n;

type Call = { functionName: string; address: string; args: readonly unknown[] };
const env = {
  plan: null as SecondaryCreationPlan | null,
  configLock: false,
  chainId: 46630,
  runs: [] as Call[][],
  switches: [] as number[],
};

const reads: Record<string, unknown> = {
  decimals: 18,
  minSecondarySeedAmount: MIN,
  secondaryMinSeedBps: 500n,
  secondaryMinGraduationUsd: 100n * 10n ** 18n,
  quoteSecondaryActivationFee: FEE,
  previewCurveForSupply: [424242n, 1n, 1n],
};

mock.module("wagmi", { namedExports: {
  useReadContract: ({ functionName }: { functionName: string }) => ({ data: reads[functionName], isError: false, isFetching: false }),
} });
mock.module(url("hooks/use-transaction-wallet.ts"), { namedExports: {
  useTransactionWallet: () => ({ address: CREATOR, isConnected: true, chainId: env.chainId, switchChain: async (id: number) => { env.switches.push(id); } }),
} });
mock.module(url("hooks/use-api.ts"), { namedExports: {
  useConfig: () => ({ data: { previewLockTrading: env.configLock, protocol: { secondaryPairActivationFeeUsd: "1" } } }),
  useAssets: () => ({ data: { assets: [{ address: USDG, symbol: "USDG", name: "USD Gold", decimals: 6, status: "ACTIVE", oracleStatus: "HEALTHY" }] } }),
} });
mock.module(url("hooks/use-transaction.ts"), { namedExports: {
  useTransaction: () => ({ state: { stage: "idle" }, reset: () => {}, busy: false, run: async (calls: Call[]) => { env.runs.push(calls.map((c) => ({ functionName: c.functionName, address: c.address, args: c.args }))); } }),
} });
mock.module(url("hooks/use-secondary-pair-creation.ts"), { namedExports: {
  useSecondaryPairCreation: () => ({ plan: env.plan }),
} });
mock.module(url("components/transaction-status.tsx"), { namedExports: { TransactionStatus: () => null } });
mock.module(url("components/wallet-button.tsx"), { namedExports: { WalletButton: () => null } });

function snapshot(o: Partial<ChainSnapshot> = {}): ChainSnapshot {
  return {
    chainId: 46630, expectedChainId: 46630, baseToken: BASE, quoteAsset: USDG, caller: CREATOR, pairFiNative: true, indexedToken: true,
    creator: CREATOR, primaryRead: "ok", primaryPairId: "0xabc", primaryStatus: "GRADUATED", primaryGraduationRequired: true,
    quoteStatus: "ACTIVE", quoteOracleHealthy: true, duplicatePair: false, callerIsCreator: true, callerIsAssetManager: false, callerIsSuperAdmin: false,
    totalSupply: (10n ** 27n).toString(), minSeed: MIN.toString(), seedBps: 500, tokenBalance: (MIN * 2n).toString(),
    activationFee: FEE.toString(), feeBalance: (FEE * 2n).toString(), secondaryGraduationTarget: "424242",
    simulationPrepared: true, simulationError: null, agentSignerRequested: false,
    previewState: "ready", previewQuote: USDG, previewSeed: MIN.toString(), chosenSeed: MIN.toString(),
    ...o,
  } as ChainSnapshot;
}

async function main() {
  const { planSecondaryPairCreation } = await import("../lib/agents/live/builder/creation-plan");
  const { render, fireEvent, act, cleanup, screen } = await import("@testing-library/react");
  const { AddPairPanel } = await import("../components/add-pair-panel");
  const { addresses } = await import("../lib/chain/addresses");

  const plan = (o: Partial<ChainSnapshot> = {}, allow: { base?: string; fee?: string } = {}) => {
    const s = snapshot(o);
    const contracts: CreationContracts = {
      factory: addresses.factory, pairRegistry: "0x6666666666666666666666666666666666666666", assetRegistry: "0x7777777777777777777777777777777777777777",
      tokenFactory: "0x8888888888888888888888888888888888888888", oracleAdapter: "0x9999999999999999999999999999999999999999",
      baseToken: s.baseToken, quoteAsset: s.quoteAsset,
    };
    return planSecondaryPairCreation({ snapshot: s, contracts, baseAllowance: allow.base ?? s.tokenBalance ?? null, feeAllowance: allow.fee ?? s.feeBalance ?? null });
  };

  const results: string[] = [];
  let failures = 0;
  const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });

  async function mount() {
    render(<AddPairPanel tokenAddress={BASE} tokenSymbol="PFT" existingQuotes={[]} primaryGraduated initialQuote={USDG} indexedToken />);
    await flush();
  }
  const createButton = () => screen.queryByRole("button", { name: "Create secondary pair" }) as HTMLButtonElement | null;
  const lockedButton = () => screen.queryByRole("button", { name: "Secondary pair locked in this preview" }) as HTMLButtonElement | null;

  async function group(name: string, p: SecondaryCreationPlan, fn: () => Promise<void>, setup: Partial<typeof env> = {}) {
    Object.assign(env, { plan: p, configLock: false, chainId: 46630, runs: [], switches: [] }, setup);
    try {
      await fn();
      results.push(`PASS ${name}`);
    } catch (err) {
      failures++;
      results.push(`FAIL ${name}: ${(err as Error).stack ?? err}`);
    } finally {
      cleanup();
      delete process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK;
    }
  }

  async function clickCreate() {
    const b = createButton();
    assert.ok(b, "Create secondary pair button rendered");
    assert.equal(b.disabled, false, "button enabled, so launch() itself must decide");
    fireEvent.click(b);
    await flush();
  }

  const fns = (calls: Call[]) => calls.map((c) => `${c.functionName}@${c.address.toLowerCase()}`);
  const factory = addresses.factory.toLowerCase();

  // Approval selection follows the plan.
  const sufficient = plan();
  assert.equal(sufficient.approval, "sufficient");
  await group("plan sufficient: exactly one tx.run with only launchSecondaryPair, plan-matched args", sufficient, async () => {
    await mount(); await clickCreate();
    assert.equal(env.runs.length, 1);
    assert.deepEqual(fns(env.runs[0]), [`launchSecondaryPair@${factory}`]);
    assert.deepEqual(env.runs[0][0].args, [{ baseToken: BASE, quoteAsset: USDG, seedAmount: MIN }]);
  });

  const baseOnly = plan({}, { base: "0" });
  assert.deepEqual(baseOnly.calls.map((c) => c.kind), ["approve-base", "launch"]);
  await group("plan requires approve-base only: base approval at plan amount, then launch", baseOnly, async () => {
    await mount(); await clickCreate();
    assert.equal(env.runs.length, 1);
    assert.deepEqual(fns(env.runs[0]), [`approve@${BASE}`, `launchSecondaryPair@${factory}`]);
    assert.deepEqual(env.runs[0][0].args, [addresses.factory, MIN]);
  });

  const feeOnly = plan({}, { fee: "0" });
  assert.deepEqual(feeOnly.calls.map((c) => c.kind), ["approve-quote", "launch"]);
  await group("plan requires approve-quote only: fee approval at plan amount, no base approval", feeOnly, async () => {
    await mount(); await clickCreate();
    assert.equal(env.runs.length, 1);
    assert.deepEqual(fns(env.runs[0]), [`approve@${USDG}`, `launchSecondaryPair@${factory}`]);
    assert.deepEqual(env.runs[0][0].args, [addresses.factory, FEE]);
  });

  const both = plan({}, { base: "0", fee: "0" });
  assert.deepEqual(both.calls.map((c) => c.kind), ["approve-base", "approve-quote", "launch"]);
  await group("plan requires both approvals: base, quote, launch in one tx.run", both, async () => {
    await mount(); await clickCreate();
    assert.equal(env.runs.length, 1);
    assert.deepEqual(fns(env.runs[0]), [`approve@${BASE}`, `approve@${USDG}`, `launchSecondaryPair@${factory}`]);
  });

  // Plan/launch mismatches: each plan is itself creatable, so only the match check can refuse.
  const mismatches: [string, SecondaryCreationPlan][] = [
    ["base token", plan({ baseToken: OTHER })],
    ["quote asset", plan({ quoteAsset: OTHER, previewQuote: OTHER })],
    ["seed", plan({ chosenSeed: (MIN + 1n).toString(), previewSeed: (MIN + 1n).toString() })],
    ["activation fee", plan({ activationFee: (FEE + 1n).toString() })],
  ];
  for (const [what, p] of mismatches) {
    assert.equal(p.canCreate, true, `${what} mismatch plan is creatable on its own`);
    await group(`plan ${what} mismatch: launch() refuses, tx.run never called`, p, async () => {
      await mount(); await clickCreate();
      assert.equal(env.runs.length, 0);
    });
  }

  const blocked = plan({ tokenBalance: "0" });
  assert.equal(blocked.canCreate, false);
  await group("plan cannot create: button disabled and tx.run never called", blocked, async () => {
    await mount();
    const b = createButton();
    assert.ok(b && b.disabled);
    fireEvent.click(b); await flush();
    assert.equal(env.runs.length, 0);
  });

  await group("config preview lock: locked label, disabled, tx.run never called", sufficient, async () => {
    await mount();
    assert.equal(createButton(), null);
    const b = lockedButton();
    assert.ok(b && b.disabled);
    assert.ok(screen.getByText("Secondary pair signing is locked in this preview."));
    fireEvent.click(b); await flush();
    assert.equal(env.runs.length, 0);
  }, { configLock: true });

  await group("hosted lock env with config false: locked label, disabled, tx.run never called", sufficient, async () => {
    process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK = "true";
    await mount();
    assert.equal(createButton(), null);
    const b = lockedButton();
    assert.ok(b && b.disabled);
    fireEvent.click(b); await flush();
    assert.equal(env.runs.length, 0);
  });

  await group("wrong chain: only the Switch button, switchChain(46630), tx.run never called", sufficient, async () => {
    await mount();
    assert.equal(createButton(), null);
    assert.equal(lockedButton(), null);
    const sw = document.querySelector('[data-chain-action="switch"]') as HTMLButtonElement | null;
    assert.ok(sw && !sw.disabled);
    fireEvent.click(sw); await flush();
    assert.deepEqual(env.switches, [46630]);
    assert.equal(env.runs.length, 0);
  }, { chainId: 1 });

  for (const r of results) console.log(r);
  const total = results.length;
  console.log(`${total - failures}/${total} secondary pair launch-plan groups passed (tx.run is a counting mock; no signing, wallet, RPC or network)`);
  if (failures) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
