import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionSync } from "../lib/auth/session-sync";
import { signOutPairFi, type PairFiWalletStore } from "../lib/wallet/logout";

test("logout cookie deletion waits for an older session refresh", async (t) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit) => {
    methods.push(init.method!);
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal);
    if (init.method === "POST") await pending;
    return Response.json({ authenticated: init.method === "POST", ownerId: "verified-owner" });
  });
  const sync = createSessionSync();
  const login = sync("fixture-token");
  const logout = sync(null);
  await Promise.resolve();
  assert.deepEqual(methods, ["POST"]);
  release();
  assert.equal(await login, "verified-owner");
  assert.equal(await logout, null);
  assert.deepEqual(methods, ["POST", "DELETE"]);
});

test("failed authentication does not block the next cookie deletion", async (t) => {
  t.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit) =>
    init.method === "POST" ? new Response(null, { status: 401 }) : Response.json({ authenticated: false }));
  const sync = createSessionSync();
  await assert.rejects(sync("expired-token"), /Session unavailable/);
  assert.equal(await sync(null), null);
});

test("a stalled refresh has a timeout and releases the cookie-write queue", async (t) => {
  const controllers: AbortController[] = [];
  t.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    assert.equal(milliseconds, 15_000);
    const controller = new AbortController();
    controllers.push(controller);
    return controller.signal;
  });
  t.mock.method(globalThis, "fetch", async (_input: unknown, init: RequestInit) => {
    if (init.method === "DELETE") return Response.json({ authenticated: false });
    return new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new Error("Fixture timeout")), { once: true });
    });
  });
  const sync = createSessionSync();
  const login = sync("fixture-token");
  const logout = sync(null);
  const rejected = assert.rejects(login, /Fixture timeout/);
  await Promise.resolve();
  controllers[0].abort();
  await rejected;
  assert.equal(await logout, null);
});

test("local authority and caches clear before failing SDK cleanup, and every cleanup is attempted", async () => {
  const data = new Map([["pairfi.public-wallet.store", "private"], ["pairfi.admin.store", "admin"]]);
  const storage: PairFiWalletStore = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
    key: (index) => [...data.keys()][index] ?? null,
    get length() { return data.size; },
  };
  const calls: string[] = [];
  const fail = async (name: string) => { calls.push(name); throw new Error("Fixture rejection"); };
  const result = signOutPairFi({
    wallets: [
      { address: "external", embedded: false, disconnect: () => fail("external") },
      { address: "embedded", embedded: true, disconnect: () => { assert.fail("Embedded keys must be retained"); } },
    ],
    disconnectWagmi: () => fail("wagmi"),
    logoutPrivy: () => fail("privy"),
    clearSelection: () => { calls.push("selection"); },
    clearQueries: () => { calls.push("queries"); },
    local: storage,
  });
  assert.deepEqual(calls.slice(0, 2), ["selection", "queries"]);
  assert.equal(data.get("pairfi.wallet.signed-out"), "signed-out");
  assert.equal(data.has("pairfi.public-wallet.store"), false);
  assert.equal(data.get("pairfi.admin.store"), "admin");
  await assert.rejects(result, /Sign-out could not fully finish/);
  assert.deepEqual(calls.slice(2).sort(), ["external", "privy", "wagmi"]);
});
