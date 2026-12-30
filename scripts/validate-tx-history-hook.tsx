/**
 * Mounted React regressions for useTxHistoryCore (jsdom + @testing-library/react).
 * Controllable (deferred) receipt readers only: no RPC, no wallet, no network, no signer.
 */
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import type { Hash } from "viem";
import type * as Core from "../hooks/use-tx-history-core";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
const g = globalThis as unknown as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
g.HTMLElement = dom.window.HTMLElement;
g.IS_REACT_ACT_ENVIRONMENT = true;
for (const k of ["VERCEL", "NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK", "PAIRFI_PREVIEW_LOCK_TRADING"]) delete process.env[k];
process.env.NEXT_PUBLIC_FACTORY_ADDRESS = "0x1111111111111111111111111111111111111111";
process.env.NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS = "0x2222222222222222222222222222222222222222";
process.env.NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS = "0x3333333333333333333333333333333333333333";

const alice = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const bob = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const h = (b: string) => `0x${b.repeat(32)}`;

type Deferred<T> = { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

async function main() {
  const { renderHook, act, cleanup } = await import("@testing-library/react");
  const core = await import("../hooks/use-tx-history-core");
  const hist = await import("../lib/tx/history");
  const conf = await import("../lib/tx/confirmation");
  const tx = await import("../lib/tx/execute-writes");
  const chainId = 31337;
  const results: string[] = [];
  let failures = 0;
  const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });

  async function group(name: string, fn: () => Promise<void>) {
    tx.resetTxGuardsForTests();
    try {
      await fn();
      results.push(`PASS ${name}`);
    } catch (err) {
      failures++;
      results.push(`FAIL ${name}: ${(err as Error).stack ?? err}`);
    } finally {
      cleanup();
    }
  }

  const rec = (account: string, hash: string, chainStatus: "pending" | "confirmed" | "reverted" = "pending", chain = chainId) => ({
    version: 2 as const, key: `k-${hash}`, chainId: chain, account, hash, label: `tx ${hash.slice(2, 4)}`, stepIndex: 0, chainStatus, indexing: "delayed" as const, updatedAt: "2026-01-01T00:00:00.000Z",
  });

  /** Reader whose every lookup is a deferred the test settles explicitly. */
  function controlledReader() {
    const calls = new Map<string, Deferred<unknown>[]>();
    const reader = {
      getTransactionReceipt: ({ hash }: { hash: Hash }) => {
        const d = deferred<unknown>();
        const list = calls.get(hash.toLowerCase()) ?? [];
        list.push(d);
        calls.set(hash.toLowerCase(), list);
        return d.promise as Promise<null>;
      },
    };
    const last = (hash: string) => {
      const list = calls.get(hash.toLowerCase());
      assert.ok(list && list.length, `no lookup issued for ${hash}`);
      return list[list.length - 1];
    };
    return {
      reader,
      calls,
      succeed: (hash: string, from: string) => last(hash).resolve({ status: "success", transactionHash: hash, from }),
      revert: (hash: string, from: string) => last(hash).resolve({ status: "reverted", transactionHash: hash, from }),
      fail: (hash: string) => last(hash).reject(new Error("rpc down")),
    };
  }

  const reconcile: Core.TxHistoryReconcile = (i) => hist.reconcileSessionRecordsDetailed(i);
  const noRetry: Core.TxHistoryRetry = async () => {
    throw new Error("retry must not be called");
  };

  type Props = { scope: { account: string; chainId: number } | null; reader: ReturnType<typeof controlledReader>["reader"] | null };
  function mount(store: ReturnType<typeof conf.memoryTxRecordStore>, initial: Props, retry: Core.TxHistoryRetry = noRetry) {
    return renderHook((p: Props) => core.useTxHistoryCore({ scope: p.scope, store, reader: p.reader, reconcile, retry, indexingCallbackId: "pairfi-indexer" }), { initialProps: initial });
  }
  const view = (entries: { hash: string; display: string; account: string }[]) => entries.map((e) => `${e.hash.slice(2, 4)}:${e.display}`).sort();

  await group("initial mount: saved records show immediately as hints, confirm only on matching receipt", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("a1")));
    store.save(rec(alice, h("a2"), "confirmed"));
    const r = controlledReader();
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader });
    assert.deepEqual(view(hook.result.current.entries), ["a1:pending", "a2:unverified"]);
    assert.equal(hook.result.current.status, "loading");
    assert.equal(hook.result.current.reconciling, true);
    await flush();
    r.succeed(h("a1"), alice);
    r.succeed(h("a2"), bob); // wrong `from`: identity mismatch must not confirm
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["a1:confirmed", "a2:unverified"]);
    assert.equal(hook.result.current.status, "ready");
  });

  await group("failed RPC: never becomes reverted; stored outcome stays unverified; truthful status", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("b1")));
    store.save(rec(alice, h("b2"), "confirmed"));
    store.save(rec(alice, h("b3"), "reverted"));
    const r = controlledReader();
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader });
    await flush();
    r.fail(h("b1"));
    r.fail(h("b2"));
    r.fail(h("b3"));
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["b1:unknown", "b2:unverified", "b3:unverified"]);
    assert.ok(hook.result.current.entries.every((e) => e.display !== "reverted" && e.display !== "confirmed"));
    assert.equal(hook.result.current.status, "partial");
    assert.deepEqual([...hook.result.current.failed].sort(), [h("b1"), h("b2"), h("b3")]);
    assert.equal(store.byHash(chainId, alice, h("b2"))?.chainStatus, "confirmed", "stored outcome not overwritten by RPC failure");
  });

  await group("no receipt reader: hints shown, status unavailable, nothing verified", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("c1"), "confirmed"));
    const hook = mount(store, { scope: { account: alice, chainId }, reader: null });
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["c1:unverified"]);
    assert.equal(hook.result.current.status, "unavailable");
  });

  await group("partial failure: one failed lookup does not block others", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("d1")));
    store.save(rec(alice, h("d2")));
    store.save(rec(alice, h("d3")));
    const r = controlledReader();
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader });
    await flush();
    assert.equal(r.calls.size, 3, "all lookups issued concurrently");
    r.fail(h("d1"));
    r.succeed(h("d2"), alice);
    r.revert(h("d3"), alice);
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["d1:unknown", "d2:confirmed", "d3:reverted"]);
    assert.deepEqual(hook.result.current.failed, [h("d1")]);
    assert.equal(hook.result.current.status, "partial");
  });

  await group("account switch with delayed receipts: previous rows invisible immediately, stale response dropped", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("e1")));
    store.save(rec(bob, h("e2")));
    const r = controlledReader();
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader });
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["e1:pending"]);
    hook.rerender({ scope: { account: bob, chainId }, reader: r.reader });
    assert.deepEqual(view(hook.result.current.entries), ["e2:pending"], "first render after switch shows only bob");
    assert.ok(hook.result.current.entries.every((e) => e.account === bob));
    r.succeed(h("e1"), alice); // alice's delayed response lands after the switch
    await flush();
    assert.ok(hook.result.current.entries.every((e) => e.account === bob), "alice never appears under bob");
    r.succeed(h("e2"), bob);
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["e2:confirmed"]);
  });

  await group("chain switch: other-chain rows invisible", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("f1")));
    store.save(rec(alice, h("f2"), "pending", chainId + 1));
    const r = controlledReader();
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader });
    assert.deepEqual(view(hook.result.current.entries), ["f1:pending"]);
    hook.rerender({ scope: { account: alice, chainId: chainId + 1 }, reader: r.reader });
    assert.deepEqual(view(hook.result.current.entries), ["f2:pending"]);
    r.succeed(h("f1"), alice);
    await flush();
    assert.ok(hook.result.current.entries.every((e) => e.chainId === chainId + 1));
  });

  await group("disconnect then reconnect: empty immediately, late response ignored, reconnect reloads hints", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("c7")));
    const r = controlledReader();
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader });
    await flush();
    hook.rerender({ scope: null, reader: r.reader });
    assert.deepEqual(hook.result.current.entries, []);
    assert.equal(hook.result.current.status, "idle");
    r.succeed(h("c7"), alice);
    await flush();
    assert.deepEqual(hook.result.current.entries, [], "late response after disconnect stays invisible");
    hook.rerender({ scope: { account: alice, chainId }, reader: r.reader });
    // already verified this session by the late (valid) receipt; it is shown, but only after reconnect
    assert.deepEqual(view(hook.result.current.entries), ["c7:confirmed"]);
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["c7:confirmed"]);
    assert.equal(hook.result.current.status, "ready");
  });

  await group("reconnect with unresolved pending: new lookup issued, old one dropped", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("c8")));
    const r = controlledReader();
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader });
    await flush();
    hook.rerender({ scope: null, reader: null });
    hook.rerender({ scope: { account: alice, chainId }, reader: r.reader });
    await flush();
    assert.equal(r.calls.get(h("c8"))?.length, 2);
    r.succeed(h("c8"), alice);
    await flush();
    assert.deepEqual(view(hook.result.current.entries), ["c8:confirmed"]);
  });

  await group("stale responses: older refresh resolving last never overwrites newer result", async () => {
    const store = conf.memoryTxRecordStore();
    const runs: Deferred<{ entries: never[]; failed: string[] }>[] = [];
    const fake: Core.TxHistoryReconcile = () => {
      const d = deferred<{ entries: never[]; failed: string[] }>();
      runs.push(d);
      return d.promise;
    };
    const r = controlledReader();
    const hook = renderHook(() => core.useTxHistoryCore({ scope: { account: alice, chainId }, store, reader: r.reader, reconcile: fake, retry: noRetry }));
    await flush();
    let p2!: Promise<void>;
    await act(async () => { p2 = hook.result.current.refresh(); });
    assert.equal(runs.length, 2);
    runs[1].resolve({ entries: [], failed: [] });
    await act(async () => { await p2; });
    assert.equal(hook.result.current.status, "ready");
    runs[0].resolve({ entries: [], failed: ["0xstale"] });
    await flush();
    assert.equal(hook.result.current.status, "ready", "older run ignored");
    assert.deepEqual(hook.result.current.failed, []);
  });

  await group("retryIndexing re-verifies current account and chain before any callback", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("d7")));
    store.save(rec(bob, h("d8")));
    const r = controlledReader();
    let calls: string[] = [];
    const spy: Core.TxHistoryRetry = async (record) => {
      calls.push(`${record.account}:${record.hash}`);
      return "indexed";
    };
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader }, spy);
    await flush();
    r.succeed(h("d7"), alice);
    await flush();
    const aliceRetry = hook.result.current.retryIndexing;
    assert.equal(await hook.result.current.retryIndexing(h("d8")), "not_allowed", "other account's hash refused");
    assert.deepEqual(calls, []);
    hook.rerender({ scope: { account: bob, chainId }, reader: r.reader });
    assert.equal(await aliceRetry(h("d7")), "not_allowed", "stale closure refused after switch");
    hook.rerender({ scope: null, reader: r.reader });
    assert.equal(await hook.result.current.retryIndexing(h("d7")), "not_allowed", "disconnected refused");
    assert.deepEqual(calls, []);
    hook.rerender({ scope: { account: alice, chainId }, reader: r.reader });
    await flush();
    await act(async () => { assert.equal(await hook.result.current.retryIndexing(h("d7")), "indexed"); });
    assert.deepEqual(calls, [`${alice}:${h("d7")}`]);
    calls = [];
    // unconfirmed record refused
    store.save(rec(alice, h("d9")));
    assert.equal(await hook.result.current.retryIndexing(h("d9")), "not_allowed");
    assert.deepEqual(calls, []);
  });

  await group("switch during indexing: previous account's result never surfaces under new account", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("e7")));
    store.save(rec(bob, h("e8")));
    const r = controlledReader();
    const pending = deferred<"indexed">();
    const spy: Core.TxHistoryRetry = async (record, _id, opts) => {
      const out = await pending.promise;
      opts.store?.save({ ...record, indexing: out });
      return out;
    };
    const hook = mount(store, { scope: { account: alice, chainId }, reader: r.reader }, spy);
    await flush();
    r.succeed(h("e7"), alice);
    await flush();
    let inFlight!: Promise<unknown>;
    await act(async () => { inFlight = hook.result.current.retryIndexing(h("e7")); });
    hook.rerender({ scope: { account: bob, chainId }, reader: r.reader });
    pending.resolve("indexed");
    await act(async () => { await inFlight; });
    await flush();
    assert.ok(hook.result.current.entries.every((e) => e.account === bob));
    assert.deepEqual(view(hook.result.current.entries), ["e8:pending"]);
  });

  await group("real allowlisted retry path refuses unverified records (no callback)", async () => {
    const store = conf.memoryTxRecordStore();
    store.save(rec(alice, h("f7"), "confirmed"));
    let called = 0;
    tx.registerIndexingCallback("hook-test-indexer", async () => { called++; });
    const real: Core.TxHistoryRetry = (record, id, opts) => tx.retryIndexingById(record, id, opts);
    const hook = renderHook(() => core.useTxHistoryCore({ scope: { account: alice, chainId }, store, reader: null, reconcile, retry: real, indexingCallbackId: "hook-test-indexer" }));
    assert.equal(await hook.result.current.retryIndexing(h("f7")), "not_allowed", "stored-but-unverified is not confirmed");
    assert.equal(called, 0);
  });

  for (const line of results) console.log(line);
  console.log(`${results.length - failures}/${results.length} mounted hook groups passed`);
  dom.window.close();
  if (failures) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
