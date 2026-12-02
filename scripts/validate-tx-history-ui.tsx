/**
 * Mounted integration tests for the transaction history page with REAL wagmi:
 * createConfig + the wagmi mock connector + a custom transport serving controllable eth_chainId /
 * eth_getTransactionReceipt. No network: global fetch throws and is recorded; signing methods are recorded.
 */
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { createRequire } from "node:module";

// Load wagmi/react-query through require so the test shares the exact module instances (and React contexts) the app code uses.
const load = createRequire(__filename);

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/transactions" });
const g = globalThis as unknown as Record<string, unknown>;
for (const k of ["window", "document", "HTMLElement", "Node", "Event", "StorageEvent", "MutationObserver", "getComputedStyle", "sessionStorage", "localStorage"]) {
  g[k] = (dom.window as unknown as Record<string, unknown>)[k];
}
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
g.IS_REACT_ACT_ENVIRONMENT = true;
for (const k of ["VERCEL", "NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK", "PAIRFI_PREVIEW_LOCK_TRADING", "NEXT_PUBLIC_CHAIN_ID", "NEXT_PUBLIC_RPC_URL", "NEXT_PUBLIC_EXPLORER_URL"]) delete process.env[k];
process.env.NEXT_PUBLIC_FACTORY_ADDRESS = "0x1111111111111111111111111111111111111111";
process.env.NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS = "0x2222222222222222222222222222222222222222";
process.env.NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS = "0x3333333333333333333333333333333333333333";

// Any network attempt (wallet RPC forwarding, /api/*, anything) is recorded and refused.
const fetchCalls: string[] = [];
const refuse = async (input: unknown) => {
  fetchCalls.push(String((input as { url?: string })?.url ?? input));
  throw new Error("network disabled in tests");
};
g.fetch = refuse;
(dom.window as unknown as Record<string, unknown>).fetch = refuse;

const SIGNING = /^(eth_sendTransaction|eth_sendRawTransaction|eth_sign|personal_sign|eth_signTypedData.*|eth_signTransaction|wallet_sendCalls)$/;
const alice = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
const bob = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";
const h = (b: string) => `0x${b.repeat(32)}`;

type Deferred<T> = { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

async function main() {
  const { render, act, cleanup, fireEvent } = load("@testing-library/react") as typeof import("@testing-library/react");
  const { WagmiProvider, createConfig } = load("wagmi") as typeof import("wagmi");
  const { mock } = load("wagmi/connectors") as typeof import("wagmi/connectors");
  const actions = load("wagmi/actions") as typeof import("wagmi/actions");
  const { custom, defineChain } = await import("viem");
  const { QueryClient, QueryClientProvider } = load("@tanstack/react-query") as typeof import("@tanstack/react-query");
  const { activeChain } = await import("../lib/chain/config");
  const conf = await import("../lib/tx/confirmation");
  const tx = await import("../lib/tx/execute-writes");
  const lock = await import("../lib/preview/hosted-trading-lock");
  const { TransactionHistory } = await import("../components/transaction-history");
  const { TransactionsView } = await import("../components/transactions-view");
  const TransactionsPage = (await import("../app/(public)/transactions/page")).default;

  const otherChain = defineChain({ id: activeChain.id + 1000, name: "Other", nativeCurrency: { name: "E", symbol: "E", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:1"] } } });

  // Controllable transport: every request recorded; receipts are deferreds settled by the test.
  const transportCalls: string[] = [];
  const walletCalls: string[] = [];
  const receipts = new Map<string, Deferred<unknown>[]>();
  const rawReceipt = (hash: string, from: string, ok: boolean) => ({
    blockHash: h("ab"), blockNumber: "0x10", contractAddress: null, cumulativeGasUsed: "0x5208", effectiveGasPrice: "0x1", from, gasUsed: "0x5208",
    logs: [], logsBloom: `0x${"0".repeat(512)}`, status: ok ? "0x1" : "0x0", to: "0x1111111111111111111111111111111111111111", transactionHash: hash, transactionIndex: "0x0", type: "0x2",
  });
  const transportFor = (chainId: number) =>
    custom({
      async request({ method, params }: { method: string; params?: unknown[] }) {
        transportCalls.push(method);
        if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
        if (method === "eth_getTransactionReceipt") {
          const hash = String((params ?? [])[0]).toLowerCase();
          const d = deferred<unknown>();
          receipts.set(hash, [...(receipts.get(hash) ?? []), d]);
          return d.promise;
        }
        throw new Error(`unexpected RPC ${method}`);
      },
    }, { retryCount: 0 });
  const lastReceipt = (hash: string) => {
    const list = receipts.get(hash.toLowerCase());
    assert.ok(list?.length, `no receipt lookup for ${hash}`);
    return list[list.length - 1];
  };

  // wagmi mock connector; its provider is wrapped only to answer eth_accounts locally and to record every wallet request.
  let walletAccounts = [alice, bob];
  const base = mock({ accounts: [alice, bob] as [`0x${string}`, `0x${string}`] });
  const mockConnector = ((cfg: Parameters<typeof base>[0]) => {
    const c = base(cfg);
    const getProvider = c.getProvider.bind(c);
    return {
      ...c,
      async getProvider(p?: { chainId?: number }) {
        const prov = (await getProvider(p)) as { request(a: { method: string; params?: unknown }): Promise<unknown> };
        return {
          ...prov,
          request: async (args: { method: string; params?: unknown }) => {
            walletCalls.push(args.method);
            if (args.method === "eth_accounts") return walletAccounts;
            return prov.request(args);
          },
        };
      },
    };
  }) as unknown as typeof base;

  let config = createConfig({ chains: [activeChain, otherChain], connectors: [mockConnector], transports: { [activeChain.id]: transportFor(activeChain.id), [otherChain.id]: transportFor(otherChain.id) }, storage: null, multiInjectedProviderDiscovery: false });

  const indexerCalls: string[] = [];
  tx.registerIndexingCallback("ui-test-indexer", async (ref) => {
    indexerCalls.push(`${ref.account}:${ref.hash}`);
  });

  const results: string[] = [];
  let failures = 0;
  const flush = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });

  function fresh() {
    sessionStorage.clear();
    tx.resetTxGuardsForTests();
    tx.registerIndexingCallback("ui-test-indexer", async (ref) => {
      indexerCalls.push(`${ref.account}:${ref.hash}`);
    });
    receipts.clear();
    walletAccounts = [alice, bob];
    config = createConfig({ chains: [activeChain, otherChain], connectors: [mockConnector], transports: { [activeChain.id]: transportFor(activeChain.id), [otherChain.id]: transportFor(otherChain.id) }, storage: null, multiInjectedProviderDiscovery: false });
  }
  function Providers({ children }: { children: React.ReactNode }) {
    const [qc] = React.useState(() => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      client.setQueryData(["config"], { dataMode: "mock" }); // ExplorerLink reads /api/config; pre-seeded so nothing is fetched
      return client;
    });
    return (
      <WagmiProvider config={config}>
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      </WagmiProvider>
    );
  }
  async function group(name: string, fn: () => Promise<void>) {
    fresh();
    const before = { fetch: fetchCalls.length, wallet: walletCalls.length, transport: transportCalls.length };
    try {
      await fn();
      const newWallet = walletCalls.slice(before.wallet);
      const newTransport = transportCalls.slice(before.transport);
      assert.deepEqual(newWallet.filter((m) => SIGNING.test(m)), [], "no signing request reached the wallet");
      assert.deepEqual(newTransport.filter((m) => SIGNING.test(m)), [], "no signing request reached the transport");
      assert.deepEqual(fetchCalls.slice(before.fetch), [], "no network fetch");
      results.push(`PASS ${name}`);
    } catch (err) {
      failures++;
      results.push(`FAIL ${name}: ${(err as Error).stack ?? err}`);
    } finally {
      cleanup();
      await act(async () => {
        try { await actions.disconnect(config); } catch { /* not connected */ }
      });
    }
  }
  const save = (account: string, hash: string, chainStatus: "pending" | "confirmed" | "reverted" = "pending", indexing: "pending" | "delayed" | "indexed" = "pending", chainId = activeChain.id) =>
    conf.browserTxRecordStore()!.save({ version: 2, key: `k-${hash}`, chainId, account, hash, label: `tx-${hash.slice(2, 4)}`, stepIndex: 0, chainStatus, indexing, updatedAt: new Date().toISOString() });
  // Only copy/explorer helpers may be buttons on this page; anything that could trade or retry is forbidden.
  const actionButtons = (c: HTMLElement) => [...c.querySelectorAll("button")].filter((b) => /retry|buy|sell|launch|swap|approve|trade|graduate|submit/i.test(`${b.textContent} ${b.getAttribute("aria-label") ?? ""}`));
  const rows = (c: HTMLElement) => [...c.querySelectorAll("[data-testid=tx-history-row]")].map((r) => `${r.getAttribute("data-hash")!.slice(2, 4)}:${r.getAttribute("data-display")}${r.getAttribute("data-indexing") ? "/" + r.getAttribute("data-indexing") : ""}`).sort();
  const connect = async () => act(async () => { await actions.connect(config, { connector: config.connectors[0] }); });
  const switchAccount = async (account: string) => act(async () => {
    walletAccounts = [account];
    (config.connectors[0] as unknown as { onAccountsChanged(a: string[]): void }).onAccountsChanged([account]);
  });

  await group("page render: route module renders the view; disconnected shows connect prompt and no rows", async () => {
    save(alice, h("a1"));
    const { container } = render(<Providers><TransactionsPage /></Providers>);
    await flush();
    assert.match(container.textContent ?? "", /Transactions/);
    assert.ok(container.querySelector("[data-testid=tx-connect-prompt]"));
    assert.deepEqual(rows(container), []);
    assert.equal(container.querySelectorAll("button").length, 0, "no controls on the disconnected page");
  });

  await group("connect: saved record shows immediately as pending hint, then confirmed from matching receipt via real wagmi public client", async () => {
    save(alice, h("b1"));
    const { container } = render(<Providers><TransactionsView /></Providers>);
    await connect();
    await flush();
    assert.deepEqual(rows(container), ["b1:pending"]);
    assert.equal(container.querySelector("[data-testid=tx-history]")?.getAttribute("data-status"), "loading");
    assert.ok(transportCalls.includes("eth_getTransactionReceipt"));
    lastReceipt(h("b1")).resolve(rawReceipt(h("b1"), alice, true));
    await flush();
    assert.deepEqual(rows(container), ["b1:confirmed/pending"]);
    assert.match(container.textContent ?? "", /still indexing/);
  });

  await group("each state renders truthfully: unverified, pending, unknown, confirmed, reverted, indexing-delayed", async () => {
    save(alice, h("c1"), "pending", "delayed");          // -> confirmed, indexing delayed
    save(alice, h("c2"));                                // -> reverted receipt
    save(alice, h("c3"));                                // -> RPC failure: unknown (never reverted)
    save(alice, h("c4"));                                // -> no receipt yet: pending
    save(alice, h("c5"), "confirmed");                   // stored outcome + RPC failure: unverified
    save(alice, h("c6"));                                // receipt from another sender: not confirmed
    const { container } = render(<Providers><TransactionsView /></Providers>);
    await connect();
    await flush();
    lastReceipt(h("c1")).resolve(rawReceipt(h("c1"), alice, true));
    lastReceipt(h("c2")).resolve(rawReceipt(h("c2"), alice, false));
    lastReceipt(h("c3")).reject(new Error("rpc down"));
    lastReceipt(h("c4")).resolve(null);
    lastReceipt(h("c5")).reject(new Error("rpc down"));
    lastReceipt(h("c6")).resolve(rawReceipt(h("c6"), bob, true));
    await flush();
    const r = rows(container);
    assert.ok(r.includes("c1:confirmed/delayed"), r.join());
    assert.ok(r.includes("c2:reverted"), r.join());
    assert.ok(r.includes("c3:unknown"), r.join());
    assert.ok(r.includes("c4:pending"), r.join());
    assert.ok(r.includes("c5:unverified"), r.join());
    assert.ok(!r.includes("c6:confirmed"), r.join());
    const text = container.textContent ?? "";
    for (const label of ["Confirmed", "Reverted", "Status unknown", "Pending", "Saved, not yet verified", "DEXOMO indexing is delayed"]) assert.ok(text.includes(label), label);
    assert.equal(container.querySelector("[data-testid=tx-history]")?.getAttribute("data-status"), "partial");
    assert.equal(actionButtons(container).length, 0, "page passes no indexing callback, so no retry control");
  });

  await group("refresh on new record: same-tab write and storage event appear for the current scope only", async () => {
    const { container } = render(<Providers><TransactionsView /></Providers>);
    await connect();
    await flush();
    assert.ok(container.querySelector("[data-testid=tx-history-empty]"));
    await act(async () => { save(alice, h("d1")); });
    await flush();
    assert.deepEqual(rows(container), ["d1:pending"], "same-tab write shows without reload");
    lastReceipt(h("d1")).resolve(rawReceipt(h("d1"), alice, true));
    await flush();
    assert.deepEqual(rows(container), ["d1:confirmed/pending"]);
    await act(async () => { save(bob, h("d2")); save(alice, h("d3"), "pending", "pending", otherChain.id); });
    await flush();
    assert.deepEqual(rows(container), ["d1:confirmed/pending"], "other account / other chain writes ignored");
    // a write from another document: raw storage write + storage event
    await act(async () => {
      const key = `${conf.TX_RECORD_PREFIX}${activeChain.id}:${alice.toLowerCase()}:${h("d4")}`;
      sessionStorage.setItem(key, JSON.stringify({ version: 2, key: "k-d4", chainId: activeChain.id, account: alice.toLowerCase(), hash: h("d4"), label: "tx-d4", stepIndex: 0, chainStatus: "pending", indexing: "pending", updatedAt: new Date().toISOString() }));
      window.dispatchEvent(new dom.window.StorageEvent("storage", { key }));
    });
    await flush();
    assert.deepEqual(rows(container), ["d1:confirmed/pending", "d4:pending"]);
    assert.ok(receipts.get(h("d4"))?.length, "new record reconciled");
  });

  await group("account switch (real wagmi change event): previous rows invisible immediately, late receipt ignored", async () => {
    save(alice, h("e1"));
    save(bob, h("e2"));
    const { container } = render(<Providers><TransactionsView /></Providers>);
    await connect();
    await flush();
    assert.deepEqual(rows(container), ["e1:pending"]);
    await switchAccount(bob);
    assert.deepEqual(rows(container), ["e2:pending"], "first commit after switch shows only bob");
    lastReceipt(h("e1")).resolve(rawReceipt(h("e1"), alice, true));
    await flush();
    assert.deepEqual(rows(container), ["e2:pending"]);
    lastReceipt(h("e2")).resolve(rawReceipt(h("e2"), bob, true));
    await flush();
    assert.deepEqual(rows(container), ["e2:confirmed/pending"]);
  });

  await group("chain switch (real wagmi switchChain): history hidden off the active chain, restored on return", async () => {
    save(alice, h("f1"));
    const { container } = render(<Providers><TransactionsView /></Providers>);
    await connect();
    await flush();
    assert.deepEqual(rows(container), ["f1:pending"]);
    await act(async () => { await actions.switchChain(config, { chainId: otherChain.id }); });
    await flush();
    assert.deepEqual(rows(container), []);
    assert.ok(container.querySelector("[data-testid=tx-wrong-chain]"));
    lastReceipt(h("f1")).resolve(rawReceipt(h("f1"), alice, true));
    await flush();
    assert.deepEqual(rows(container), []);
    await act(async () => { await actions.switchChain(config, { chainId: activeChain.id }); });
    await flush();
    assert.deepEqual(rows(container), ["f1:confirmed/pending"]);
  });

  await group("disconnect and reconnect: rows vanish immediately; reconnect reloads hints", async () => {
    save(alice, h("a7"));
    const { container } = render(<Providers><TransactionsView /></Providers>);
    await connect();
    await flush();
    assert.deepEqual(rows(container), ["a7:pending"]);
    await act(async () => { await actions.disconnect(config); });
    assert.deepEqual(rows(container), []);
    assert.ok(container.querySelector("[data-testid=tx-connect-prompt]"));
    await connect();
    await flush();
    assert.deepEqual(rows(container), ["a7:pending"]);
    lastReceipt(h("a7")).resolve(rawReceipt(h("a7"), alice, true));
    await flush();
    assert.deepEqual(rows(container), ["a7:confirmed/pending"]);
  });

  await group("non-signing retry: allowlisted callback only, no signing request, no submission", async () => {
    save(alice, h("b8"), "pending", "delayed");
    const { container } = render(<Providers><TransactionHistory indexingCallbackId="ui-test-indexer" /></Providers>);
    await connect();
    await flush();
    lastReceipt(h("b8")).resolve(rawReceipt(h("b8"), alice, true));
    await flush();
    assert.deepEqual(rows(container), ["b8:confirmed/delayed"]);
    const button = [...container.querySelectorAll("button")].find((b) => /Retry indexing/.test(b.textContent ?? ""));
    assert.ok(button, "retry control shown for confirmed + delayed");
    const before = indexerCalls.length;
    const txBefore = transportCalls.length;
    await act(async () => { fireEvent.click(button!); });
    await flush();
    assert.deepEqual(indexerCalls.slice(before), [`${alice.toLowerCase()}:${h("b8")}`]);
    assert.deepEqual(rows(container), ["b8:confirmed/indexed"]);
    assert.deepEqual(transportCalls.slice(txBefore).filter((m) => m !== "eth_getTransactionReceipt" && m !== "eth_chainId"), [], "retry made no other RPC");
  });

  await group("hosted lock: page renders under the RC2 lock, trading stays locked, no trading control on the page", async () => {
    process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK = "true";
    try {
      save(alice, h("c9"));
      const { container } = render(<Providers><TransactionsPage /></Providers>);
      await connect();
      await flush();
      assert.deepEqual(rows(container), ["c9:pending"]);
      assert.equal(lock.tradingPathLocked(false), true);
      assert.equal(lock.tradingPathLocked(undefined), true);
      assert.equal(lock.hostedWriteBlocked(["buy"]), true);
      assert.equal(lock.hostedWriteBlocked(["sell"]), true);
      assert.equal(actionButtons(container).length, 0);
      assert.doesNotMatch(container.textContent ?? "", /\b(Buy|Sell|Launch|Swap)\b/);
    } finally {
      delete process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK;
    }
    assert.equal(lock.tradingPathLocked(false), false, "off-host default unchanged");
  });

  await group("no network: full page lifecycle performs zero fetches (fetch throws if called)", async () => {
    save(alice, h("d9"));
    const { container } = render(<Providers><TransactionsPage /></Providers>);
    await connect();
    await flush();
    lastReceipt(h("d9")).resolve(rawReceipt(h("d9"), alice, true));
    await flush();
    await switchAccount(bob);
    await act(async () => { await actions.disconnect(config); });
    await flush();
    assert.ok(container.querySelector("[data-testid=tx-connect-prompt]"));
    assert.equal(fetchCalls.length, 0, `fetch calls: ${fetchCalls.join(",")}`);
  });

  for (const line of results) console.log(line);
  console.log(`${results.length - failures}/${results.length} transaction history UI integration groups passed`);
  console.log(`totals: fetch=${fetchCalls.length} walletSigning=${walletCalls.filter((m) => SIGNING.test(m)).length} transportSigning=${transportCalls.filter((m) => SIGNING.test(m)).length}`);
  dom.window.close();
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
