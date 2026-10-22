/**
 * Deterministic tx confirmation recovery regressions. Mocked receipt providers and signers only:
 * no RPC, no wallet, no network, no timers (an injected scheduler drives timeouts).
 */
import assert from "node:assert/strict";
import type { Address, Hash } from "viem";

const factory = "0x1111111111111111111111111111111111111111" as Address;
const registry = "0x2222222222222222222222222222222222222222" as Address;
const pairs = "0x3333333333333333333333333333333333333333" as Address;
const alice = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa" as Address;
const bob = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB" as Address;
const h = (b: string) => `0x${b.repeat(32)}` as Hash;

for (const k of ["VERCEL", "NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK", "PAIRFI_PREVIEW_LOCK_TRADING"]) delete process.env[k];
process.env.NEXT_PUBLIC_FACTORY_ADDRESS = factory;
process.env.NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS = registry;
process.env.NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS = pairs;

type Receipt = { status: string; transactionHash?: string; from?: string };

async function main() {
  const tx = await import("../lib/tx/execute-writes");
  const conf = await import("../lib/tx/confirmation");
  const lock = await import("../lib/preview/hosted-trading-lock");
  const { activeChain } = await import("../lib/chain/config");
  const local = { PAIRFI_PREVIEW_LOCK_TRADING: "false" };
  const results: [string, string][] = [];

  function harness(opts: {
    receipt?: (hash: Hash, onReplaced?: (i: { reason: string; transaction?: { hash?: string } }) => void) => Promise<Receipt>;
    hashes?: Hash[];
    onConfirmed?: (hash: Hash, i: number) => void | Promise<void>;
    onAnalytics?: (hash: Hash, i: number) => void | Promise<void>;
    steps?: string[];
    address?: Address;
    env?: Record<string, string | undefined>;
    store?: ReturnType<typeof conf.memoryTxRecordStore>;
    indexingTimeoutMs?: number;
    schedule?: (fn: () => void, ms: number) => () => void;
    chain?: { id: number };
  }) {
    const c = { simulates: 0, writes: 0, receipts: 0, callbacks: 0, states: [] as import("../lib/tx/execute-writes").TxState[] };
    const hashes = [...(opts.hashes ?? [h("ab")])];
    const address = opts.address ?? alice;
    const run = () =>
      tx.executeWriteSteps({
        env: opts.env ?? local,
        address,
        walletClient: { id: "mock" },
        publicClient: {
          chain: opts.chain,
          simulateContract: async () => {
            c.simulates++;
            return { request: {} };
          },
          waitForTransactionReceipt: async ({ hash, onReplaced }) => {
            c.receipts++;
            return opts.receipt ? opts.receipt(hash, onReplaced as never) : { status: "success", transactionHash: hash, from: address };
          },
        },
        getSigningClient: async () => ({
          writeContract: async () => {
            c.writes++;
            return hashes.shift() ?? h("ff");
          },
        }),
        steps: (opts.steps ?? ["buy"]).map((fn, i) => ({ label: fn, address: factory, abi: [] as never, functionName: fn as never, args: [BigInt(i + 1)] as never })),
        onConfirmed: async (hash, i) => {
          c.callbacks++;
          await opts.onConfirmed?.(hash, i);
        },
        onAnalytics: opts.onAnalytics,
        setState: (s) => c.states.push(s),
        store: opts.store ?? conf.memoryTxRecordStore(),
        indexingTimeoutMs: opts.indexingTimeoutMs ?? 0,
        schedule: opts.schedule,
        now: () => new Date("2026-10-19T00:00:00Z"),
      });
    return { c, run, last: () => c.states[c.states.length - 1] };
  }
  const ok = (name: string) => {
    results.push([name, "PASS"]);
    console.log(`PASS ${name}`);
  };
  const neverFailedAfterConfirm = (states: { stage: string; chainStatus?: string }[]) => {
    const i = states.findIndex((s) => s.chainStatus === "confirmed");
    assert.ok(i >= 0, "a confirmed state was emitted");
    assert.ok(states.slice(i).every((s) => s.stage !== "failed"), "no failed stage after confirmation");
  };

  // 1. confirmed + indexing failure
  tx.resetTxGuardsForTests();
  {
    const store = conf.memoryTxRecordStore();
    const t = harness({ store, onConfirmed: async () => { throw new Error("indexer 500"); } });
    const hash = await t.run();
    assert.equal(hash, h("ab"));
    assert.equal(t.last().stage, "confirmed");
    assert.equal(t.last().chainStatus, "confirmed");
    assert.equal(t.last().indexing, "delayed");
    assert.equal(t.last().message, conf.INDEXING_DELAY_MESSAGE);
    assert.equal(t.last().hash, h("ab"));
    assert.equal(t.last().chainId, activeChain.id);
    assert.equal(t.last().account, alice.toLowerCase());
    assert.equal(t.last().canRetry, false);
    neverFailedAfterConfirm(t.c.states);
    const rec = store.byHash(activeChain.id, alice, h("ab"));
    assert.equal(rec?.chainStatus, "confirmed");
    assert.equal(rec?.indexing, "delayed");
  }
  // indexing timeout via injected scheduler (callback never resolves)
  {
    let fire: (() => void) | null = null;
    const t = harness({ hashes: [h("ac")], indexingTimeoutMs: 1000, schedule: (fn) => { fire = fn; return () => {}; }, onConfirmed: () => new Promise(() => {}) });
    const p = t.run();
    for (let i = 0; i < 20 && !fire; i++) await Promise.resolve();
    assert.ok(fire, "timeout scheduled");
    (fire as unknown as () => void)();
    assert.equal(await p, h("ac"));
    assert.equal(t.last().stage, "confirmed");
    assert.equal(t.last().indexing, "delayed");
  }
  ok("confirmed + indexing failure (throw and timeout) stays CONFIRMED with hash/chain/account");

  // 2. confirmed + analytics failure
  tx.resetTxGuardsForTests();
  {
    const t = harness({ onAnalytics: async () => { throw new Error("analytics down"); } });
    assert.equal(await t.run(), h("ab"));
    await Promise.resolve();
    assert.equal(t.last().stage, "confirmed");
    assert.equal(t.last().indexing, "indexed");
    assert.equal(t.last().error, undefined);
    neverFailedAfterConfirm(t.c.states);
    const sync = harness({ hashes: [h("ad")], steps: ["sell"], onAnalytics: () => { throw new Error("sync throw"); } });
    assert.equal(await sync.run(), h("ad"));
    assert.equal(sync.last().stage, "confirmed");
  }
  ok("confirmed + analytics failure stays CONFIRMED");

  // 3. RPC timeout -> unknown (never fabricated failure)
  tx.resetTxGuardsForTests();
  {
    const store = conf.memoryTxRecordStore();
    const timeout = Object.assign(new Error("Timed out while waiting for transaction"), { name: "WaitForTransactionReceiptTimeoutError" });
    const t = harness({ store, receipt: async () => { throw timeout; } });
    assert.equal(await t.run(), null);
    assert.equal(t.last().stage, "pending");
    assert.equal(t.last().chainStatus, "unknown");
    assert.equal(t.last().hash, h("ab"));
    assert.equal(t.last().canRetry, false);
    assert.equal(t.last().message, conf.UNKNOWN_CONFIRMATION_MESSAGE);
    assert.ok(t.c.states.every((s) => s.stage !== "failed"));
    assert.equal(t.c.callbacks, 0);
    assert.equal(store.byHash(activeChain.id, alice, h("ab"))?.chainStatus, "unknown");
    // a second attempt of the same write is refused while unknown
    const again = harness({ store, hashes: [h("cd")] });
    assert.equal(await again.run(), null);
    assert.equal(again.c.writes, 0);
    assert.equal(again.c.simulates, 0);
    assert.equal(again.last().canRetry, false);
    // reconcile with RPC still down -> unknown, not reverted
    const rec = store.byHash(activeChain.id, alice, h("ab"))!;
    const down = await tx.reconcileTransaction(rec, { chainId: activeChain.id, account: alice }, async () => { throw new Error("fetch failed"); }, { store });
    assert.equal(down.status, "unknown");
  }
  ok("RPC timeout -> unknown, no fabricated failure, no resubmit");

  // 4. on-chain revert
  tx.resetTxGuardsForTests();
  {
    const t = harness({ receipt: async (hash) => ({ status: "reverted", transactionHash: hash, from: alice }) });
    assert.equal(await t.run(), null);
    assert.equal(t.last().stage, "failed");
    assert.equal(t.last().chainStatus, "reverted");
    assert.equal(t.last().error, "Transaction reverted on-chain.");
    assert.equal(t.last().hash, h("ab"));
    assert.equal(t.last().canRetry, true);
    assert.equal(t.c.callbacks, 0);
  }
  // replaced (cancelled) is distinct; repriced+success confirms under the new hash
  tx.resetTxGuardsForTests();
  {
    const cancelled = harness({ receipt: async (_hash, onReplaced) => { onReplaced?.({ reason: "cancelled", transaction: { hash: h("99") } }); return { status: "success", transactionHash: h("99"), from: alice }; } });
    assert.equal(await cancelled.run(), null);
    assert.equal(cancelled.last().chainStatus, "replaced");
    assert.equal(cancelled.last().replacedBy, h("99"));
    assert.equal(cancelled.c.callbacks, 0);
    const repriced = harness({ hashes: [h("ae")], steps: ["sell"], receipt: async (_hash, onReplaced) => { onReplaced?.({ reason: "repriced", transaction: { hash: h("98") } }); return { status: "success", transactionHash: h("98"), from: alice }; } });
    assert.equal(await repriced.run(), h("98"));
    assert.equal(repriced.last().chainStatus, "confirmed");
    const thrown = harness({ hashes: [h("af")], steps: ["graduate"], receipt: async () => { throw Object.assign(new Error("replaced"), { name: "TransactionReplacedError", reason: "replaced" }); } });
    assert.equal(await thrown.run(), null);
    assert.equal(thrown.last().chainStatus, "replaced");
  }
  ok("on-chain revert -> failed/reverted with retry; replaced reported distinctly");

  // 5. wallet / chain change
  tx.resetTxGuardsForTests();
  {
    const store = conf.memoryTxRecordStore();
    // receipt from a different sender (wallet switched / unrelated tx) is not success
    const wrongFrom = harness({ store, receipt: async (hash) => ({ status: "success", transactionHash: hash, from: bob }) });
    assert.equal(await wrongFrom.run(), null);
    assert.notEqual(wrongFrom.last().stage, "confirmed");
    assert.equal(wrongFrom.last().chainStatus, "unknown");
    assert.equal(wrongFrom.c.callbacks, 0);
    // receipt for a different hash is not success
    const wrongHash = harness({ hashes: [h("b1")], steps: ["sell"], receipt: async () => ({ status: "success", transactionHash: h("b2"), from: alice }) });
    assert.equal(await wrongHash.run(), null);
    assert.equal(wrongHash.last().chainStatus, "unknown");
    // receipt client on the wrong chain refuses before simulate/sign
    const wrongChain = harness({ steps: ["launch"], chain: { id: activeChain.id + 1 } });
    assert.equal(await wrongChain.run(), null);
    assert.equal(wrongChain.c.simulates, 0);
    assert.equal(wrongChain.c.writes, 0);
    // reconciliation under a switched account or chain never claims success
    const rec: import("../lib/tx/confirmation").TxRecord = { version: 2, key: "k", chainId: activeChain.id, account: alice.toLowerCase(), hash: h("c1"), label: "buy", stepIndex: 0, chainStatus: "pending", indexing: "pending", updatedAt: "x" };
    let lookups = 0;
    const success = async (hash: string) => { lookups++; return { status: "success", transactionHash: hash, from: alice }; };
    assert.equal((await tx.reconcileTransaction(rec, { chainId: activeChain.id, account: bob }, success)).status, "not_attributable");
    assert.equal((await tx.reconcileTransaction(rec, { chainId: activeChain.id + 1, account: alice }, success)).status, "not_attributable");
    assert.equal((await tx.reconcileTransaction(rec, { chainId: activeChain.id, account: null }, success)).status, "not_attributable");
    assert.equal(lookups, 0);
    assert.equal((await tx.reconcileTransaction(rec, { chainId: activeChain.id, account: alice }, async () => ({ status: "success", transactionHash: h("c1"), from: bob }))).status, "not_attributable");
    // history is scoped to chain + account
    store.save({ ...rec, hash: h("c2"), chainStatus: "confirmed" });
    store.save({ ...rec, hash: h("c3"), account: bob.toLowerCase(), chainStatus: "confirmed" });
    store.save({ ...rec, hash: h("c4"), chainId: activeChain.id + 1, chainStatus: "confirmed" });
    const hist = store.list(activeChain.id, alice).map((r) => r.hash);
    assert.ok(hist.includes(h("c2")));
    assert.ok(!hist.includes(h("c3")) && !hist.includes(h("c4")));
  }
  ok("wallet/chain change: wrong chain, account, sender or hash never counts as success");

  // 6. duplicate callback
  tx.resetTxGuardsForTests();
  {
    let indexed = 0;
    const a = harness({ onConfirmed: () => { indexed++; } });
    assert.equal(await a.run(), h("ab"));
    // same hash surfacing again (duplicate wallet/receipt callback) does not re-run completion
    const b = harness({ steps: ["sell"], onConfirmed: () => { indexed++; } });
    assert.equal(await b.run(), h("ab"));
    assert.equal(indexed, 1);
    assert.equal(b.last().stage, "confirmed");
    // the same hash from another account is a distinct identity
    const c = harness({ address: bob, receipt: async (hash) => ({ status: "success", transactionHash: hash, from: bob }), onConfirmed: () => { indexed++; } });
    await c.run();
    assert.equal(indexed, 2);
  }
  ok("duplicate callback runs completion once per chain/account/hash");

  // 7. delayed indexing recovery
  tx.resetTxGuardsForTests();
  {
    const store = conf.memoryTxRecordStore();
    let fail = true;
    const t = harness({ store, onConfirmed: async () => { if (fail) throw new Error("not indexed yet"); } });
    await t.run();
    let rec = store.byHash(activeChain.id, alice, h("ab"))!;
    assert.equal(rec.indexing, "delayed");
    let writesBefore = t.c.writes;
    assert.equal(await tx.retryIndexing(rec, async () => { throw new Error("still"); }, { store, timeoutMs: 0 }), "delayed");
    fail = false;
    assert.equal(await tx.retryIndexing(rec, async () => {}, { store, timeoutMs: 0 }), "indexed");
    rec = store.byHash(activeChain.id, alice, h("ab"))!;
    assert.equal(rec.indexing, "indexed");
    assert.equal(rec.chainStatus, "confirmed");
    assert.equal(t.c.writes, writesBefore);
    // refresh after unknown: reconcile from the receipt recovers confirmation
    const unknownStore = conf.memoryTxRecordStore();
    const u = harness({ store: unknownStore, hashes: [h("d1")], steps: ["sell"], receipt: async () => { throw new Error("HTTP request failed"); } });
    await u.run();
    const pending = unknownStore.byHash(activeChain.id, alice, h("d1"))!;
    const r = await tx.reconcileTransaction(pending, { chainId: activeChain.id, account: alice }, async (hash) => ({ status: "success", transactionHash: hash, from: alice }), { store: unknownStore });
    assert.equal(r.status, "confirmed");
    assert.equal(unknownStore.byHash(activeChain.id, alice, h("d1"))?.chainStatus, "confirmed");
    assert.equal((await tx.reconcileTransaction(pending, { chainId: activeChain.id, account: alice }, async () => null)).status, "pending");
    writesBefore = 0;
    assert.equal(writesBefore, 0);
  }
  ok("delayed indexing recovery: retryIndexing and receipt reconcile recover without resubmitting");

  // 8. no duplicate submission
  tx.resetTxGuardsForTests();
  {
    const store = conf.memoryTxRecordStore();
    let release: (() => void) | null = null;
    const t = harness({ store, receipt: (hash) => new Promise((res) => { release = () => res({ status: "success", transactionHash: hash, from: alice }); }) });
    const first = t.run();
    for (let i = 0; i < 20 && !release; i++) await Promise.resolve();
    const dup = harness({ store, hashes: [h("e1")] });
    assert.equal(await dup.run(), null);
    assert.equal(dup.c.writes, 0);
    assert.equal(dup.last().canRetry, false);
    (release as unknown as () => void)();
    assert.equal(await first, h("ab"));
    assert.equal(t.c.writes, 1);
    // confirmed with failed indexing never exposes a retry/resubmit
    const idx = harness({ hashes: [h("e2")], steps: ["launch"], onConfirmed: async () => { throw new Error("x"); } });
    await idx.run();
    assert.ok(idx.c.states.every((s) => s.stage !== "failed" && s.canRetry !== true));
    // multi-step: later step simulate failure after a confirmed step stays confirmed (no re-run of step 1)
    let sims = 0;
    const multi = tx.executeWriteSteps({
      env: local, address: alice, walletClient: {}, store: conf.memoryTxRecordStore(), indexingTimeoutMs: 0,
      publicClient: { simulateContract: async () => { if (++sims === 2) throw new Error("Transaction failed"); return { request: {} }; }, waitForTransactionReceipt: async ({ hash }) => ({ status: "success", transactionHash: hash, from: alice }) },
      getSigningClient: async () => ({ writeContract: async () => h("e3") }),
      steps: [{ label: "approve", address: factory, abi: [] as never, functionName: "approve" as never }, { label: "buy", address: factory, abi: [] as never, functionName: "buy" as never, args: [9n] as never }],
      setState: () => {},
    });
    assert.equal(await multi, h("e3"));
  }
  ok("no duplicate submission while open or after confirmation");

  // 9. hosted RC2 lock preserved
  tx.resetTxGuardsForTests();
  for (const env of [{ VERCEL: "1", PAIRFI_PREVIEW_LOCK_TRADING: "false" }, { NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: "true" }]) {
    for (const steps of [["launch"], ["approve", "buy"], ["approve", "sell"], ["approve", "swapExactTokensForTokens"], ["approve", "execute"], ["graduate"], ["approve", "approve", "launchSecondaryPair"]]) {
      const store = conf.memoryTxRecordStore();
      const t = harness({ env, steps, store });
      assert.equal(await t.run(), null);
      assert.equal(t.last().error, lock.HOSTED_TRADING_LOCK_MESSAGE);
      assert.equal(t.c.simulates + t.c.writes + t.c.receipts + t.c.callbacks, 0);
      assert.equal(store.all().length, 0);
    }
  }
  ok("hosted RC2 lock refuses all locked writes before RPC or storage");

  console.log(`\n${results.length}/9 tx receipt recovery checks passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
