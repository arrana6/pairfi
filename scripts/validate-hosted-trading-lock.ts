/**
 * Hosted Preview trading lock.
 * Native /api/config may return previewLockTrading:false. VERCEL=1 must still refuse
 * Launch, Buy, Sell, graduation, and secondary-pair signing before any RPC or wallet write.
 * No network, database, RPC, or blockchain transaction.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Address, Hash } from "viem";

const root = process.cwd();
const read = (path: string) => readFileSync(`${root}/${path}`, "utf8");
const factory = "0x1111111111111111111111111111111111111111" as Address;
const registry = "0x2222222222222222222222222222222222222222" as Address;
const pairs = "0x3333333333333333333333333333333333333333" as Address;
const token = "fixture-native-token-at-least-32-chars";
const host = "pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app";
const fakeHash = `0x${"ab".repeat(32)}` as Hash;

const saved = {
  VERCEL: process.env.VERCEL,
  PAIRFI_PREVIEW_LOCK_TRADING: process.env.PAIRFI_PREVIEW_LOCK_TRADING,
  NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: process.env.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK,
  PAIRFI_NATIVE_API_URL: process.env.PAIRFI_NATIVE_API_URL,
  PAIRFI_NATIVE_API_TOKEN: process.env.PAIRFI_NATIVE_API_TOKEN,
  NEXT_PUBLIC_FACTORY_ADDRESS: process.env.NEXT_PUBLIC_FACTORY_ADDRESS,
  NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS: process.env.NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS,
  NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS: process.env.NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS,
};

function restoreEnv() {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function applyEnv(values: Record<string, string | undefined>) {
  for (const key of Object.keys(saved)) {
    const value = values[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

const hosted = {
  VERCEL: "1",
  PAIRFI_PREVIEW_LOCK_TRADING: "false",
  NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: undefined,
  PAIRFI_NATIVE_API_URL: "https://native.fixture.invalid",
  PAIRFI_NATIVE_API_TOKEN: token,
  NEXT_PUBLIC_FACTORY_ADDRESS: factory,
  NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS: registry,
  NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS: pairs,
} as Record<string, string | undefined>;

async function main() {
  applyEnv({
    ...hosted,
    VERCEL: undefined,
    NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: undefined,
  });

  const lock = await import("../lib/preview/hosted-trading-lock");
  const { executeWriteSteps } = await import("../lib/tx/execute-writes");
  const { GET } = await import("../app/api/config/route");
  const { canExecuteTrade } = await import("../lib/product/graduation");

  const hostedRecord = { VERCEL: "1", PAIRFI_PREVIEW_LOCK_TRADING: "false" };
  const browserRecord = { NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: "true", PAIRFI_PREVIEW_LOCK_TRADING: "false" };
  const localRecord = { PAIRFI_PREVIEW_LOCK_TRADING: "false" };

  assert.equal(lock.hostedTradingLocked(hostedRecord), true);
  assert.equal(lock.hostedTradingLocked(browserRecord), true);
  assert.equal(lock.hostedTradingLocked(localRecord), false);
  assert.equal(lock.tradingPathLocked(false, hostedRecord), true);
  assert.equal(lock.tradingPathLocked(undefined, hostedRecord), true);
  assert.equal(lock.tradingPathLocked(false, browserRecord), true);
  assert.equal(lock.tradingPathLocked(undefined, localRecord), false);
  assert.equal(lock.tradingPathLocked(true, localRecord), true);
  assert.equal(canExecuteTrade("curve", false, "ACTIVE_CURVE"), true);
  console.log("PASS hosted lock dominates proxied false and missing config");

  const originalFetch = globalThis.fetch;
  let nativePreviewLock: boolean | undefined = false;
  let fetches = 0;
  globalThis.fetch = async (input) => {
    fetches += 1;
    const url = new URL(String(input));
    assert.equal(url.host, "native.fixture.invalid");
    assert.equal(url.pathname, "/api/config");
    const body = { previewLockTrading: nativePreviewLock, chain: { id: 46630 }, marker: "native" };
    return Response.json(body);
  };

  try {
    applyEnv(hosted);
    nativePreviewLock = false;
    fetches = 0;
    const overwritten = await GET(new Request(`https://${host}/api/config`));
    const overwrittenBody = (await overwritten.json()) as { previewLockTrading?: boolean; marker?: string; chain?: { id?: number } };
    assert.equal(overwritten.status, 200);
    assert.equal(fetches, 1);
    assert.equal(overwrittenBody.marker, "native");
    assert.equal(overwrittenBody.chain?.id, 46630);
    assert.equal(overwrittenBody.previewLockTrading, true);

    nativePreviewLock = undefined;
    const missing = await GET(new Request(`https://${host}/api/config`));
    const missingBody = (await missing.json()) as { previewLockTrading?: boolean };
    assert.equal(missingBody.previewLockTrading, true);

    applyEnv({ ...hosted, VERCEL: undefined });
    nativePreviewLock = false;
    const localProxy = await GET(new Request(`https://${host}/api/config`));
    const localBody = (await localProxy.json()) as { previewLockTrading?: boolean; marker?: string };
    assert.equal(localBody.previewLockTrading, false);
    assert.equal(localBody.marker, "native");
    console.log("PASS /api/config overwrites Native previewLockTrading only while hosted");
  } finally {
    globalThis.fetch = originalFetch;
  }

  async function attempt(functionNames: string[], env: Record<string, string | undefined> | undefined) {
    let simulates = 0;
    let writes = 0;
    let skips = 0;
    let signingClients = 0;
    let state: { stage: string; error?: string; hash?: Hash } = { stage: "idle" };
    const hash = await executeWriteSteps({
      env,
      address: factory,
      walletClient: { id: "mock-wallet" },
      publicClient: {
        simulateContract: async () => {
          simulates += 1;
          return { request: { account: factory } };
        },
        // Realistic viem receipt: definitive attribution needs a matching hash and sender.
        waitForTransactionReceipt: async ({ hash }: { hash: Hash }) => ({ status: "success", transactionHash: hash, from: factory }),
      },
      getSigningClient: async () => {
        signingClients += 1;
        return {
          writeContract: async () => {
            writes += 1;
            return fakeHash;
          },
        };
      },
      steps: functionNames.map((functionName) => ({
        label: functionName,
        address: factory,
        abi: [] as never,
        functionName: functionName as never,
        skip: async () => {
          skips += 1;
          return false;
        },
      })),
      setState: (next) => {
        state = next;
      },
    });
    return { hash, state, simulates, writes, skips, signingClients };
  }

  const paths: { name: string; steps: string[] }[] = [
    { name: "launch", steps: ["launch"] },
    { name: "buy", steps: ["approve", "buy"] },
    { name: "sell", steps: ["approve", "sell"] },
    { name: "buy-v2", steps: ["approve", "swapExactTokensForTokens"] },
    { name: "sell-v4", steps: ["approve", "execute"] },
    { name: "graduation", steps: ["graduate"] },
    { name: "secondary-pair", steps: ["approve", "approve", "launchSecondaryPair"] },
  ];

  for (const env of [hostedRecord, browserRecord]) {
    for (const path of paths) {
      const result = await attempt(path.steps, env);
      assert.equal(result.hash, null, path.name);
      assert.equal(result.state.error, lock.HOSTED_TRADING_LOCK_MESSAGE, path.name);
      assert.equal(result.simulates, 0, path.name);
      assert.equal(result.writes, 0, path.name);
      assert.equal(result.skips, 0, path.name);
      assert.equal(result.signingClients, 0, path.name);
    }
  }
  console.log("PASS five signing paths refuse before RPC when Native lock is false");

  const localBuy = await attempt(["buy"], localRecord);
  assert.equal(localBuy.writes, 1);
  assert.equal(localBuy.simulates, 1);
  assert.equal(localBuy.hash, fakeHash);

  const hostedClaim = await attempt(["claimCreatorFees"], hostedRecord);
  assert.equal(hostedClaim.writes, 1);
  assert.equal(hostedClaim.hash, fakeHash);
  console.log("PASS local buys and unrelated hosted writes still reach the mock signer");

  const hook = read("hooks/use-transaction.ts");
  const executor = read("lib/tx/execute-writes.ts");
  const configRoute = read("app/api/config/route.ts");
  const nextConfig = read("next.config.ts");
  const launch = read("components/launch-wizard.tsx");
  const trading = read("components/trading-panel.tsx");
  const secondary = read("components/add-pair-panel.tsx");
  const lockSource = read("lib/preview/hosted-trading-lock.ts");
  assert.match(hook, /executeWriteSteps/);
  assert.doesNotMatch(hook, /simulateContract|writeContract/);
  assert.ok(executor.indexOf("hostedWriteBlocked") < executor.indexOf("simulateContract"));
  assert.ok(executor.indexOf("hostedWriteBlocked") < executor.indexOf("signer.writeContract"));
  assert.match(configRoute, /stampHostedConfigResponse/);
  assert.match(nextConfig, /VERCEL === "1" \? \{ NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: "true" \}/);
  assert.match(lockSource, /process\.env\.NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK/);
  assert.match(launch, /tradingPathLocked\(config\?\.previewLockTrading\)/);
  assert.match(launch, /if \(previewLocked\) return;/);
  assert.match(trading, /tradingPathLocked\(config\?\.previewLockTrading\)/);
  assert.match(trading, /canExecuteTrade\(venue, previewLocked/);
  assert.match(trading, /if \(previewLocked \|\| !isProtocolConfigured\) return;/);
  assert.match(secondary, /tradingPathLocked\(config\?\.previewLockTrading\)/);
  assert.match(secondary, /if \(previewLocked \|\| !canSign/);
  console.log("PASS UI, config proxy, and signer share the hosted lock");

  const savedDatabaseUrl = process.env.DATABASE_URL;
  const savedNativeDatabaseUrl = process.env.PAIRFI_NATIVE_DATABASE_URL;
  delete process.env.DATABASE_URL;
  delete process.env.PAIRFI_NATIVE_DATABASE_URL;
  applyEnv({
    VERCEL: undefined,
    PAIRFI_NATIVE_API_URL: undefined,
    PAIRFI_NATIVE_API_TOKEN: undefined,
    PAIRFI_PREVIEW_LOCK_TRADING: undefined,
    NEXT_PUBLIC_PAIRFI_HOSTED_TRADING_LOCK: undefined,
  });
  try {
    const missingNative = await GET(new Request("http://127.0.0.1:4186/api/config"));
    const missingBody = (await missingNative.json()) as {
      nativeAvailable?: boolean;
      protocol?: unknown;
      nativeUnavailableReason?: string;
      previewLockTrading?: boolean;
    };
    assert.equal(missingNative.status, 200);
    assert.equal(missingBody.nativeAvailable, false);
    assert.equal(missingBody.protocol, null);
    assert.match(missingBody.nativeUnavailableReason ?? "", /46630/);
    assert.match(missingBody.nativeUnavailableReason ?? "", /4663/);
    assert.equal(Object.hasOwn(missingBody, "previewLockTrading"), true);
    assert.doesNotMatch(JSON.stringify(missingBody), /priceUsd|discoveredMarket/i);
    console.log("PASS unconfigured Native /api/config is an unavailable state");
  } finally {
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabaseUrl;
    if (savedNativeDatabaseUrl === undefined) delete process.env.PAIRFI_NATIVE_DATABASE_URL;
    else process.env.PAIRFI_NATIVE_DATABASE_URL = savedNativeDatabaseUrl;
  }

  console.log("hosted trading lock proof passed");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(restoreEnv);
