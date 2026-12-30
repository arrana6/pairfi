/**
 * Child process for real local Redis admission checks.
 * Connects only to DISCOVERY_ADMIT_TEST_REDIS_URL on loopback.
 * Does not load hosted REDIS_URL, open live RPC, or use a wallet.
 */
import { identifySearchQuery } from "../lib/discovery/ca-search-integration";
import {
  admitDiscoveryRpcLookup,
  redisAdmissionStore,
  releaseDiscoveryRpcLookup,
} from "../lib/discovery/ca-rpc-admission";
import type { ReadOnlyChainProvider } from "../lib/discovery/ca-chain-lookup";

function loopbackUrl(raw: string | undefined): string {
  const url = raw?.trim() ?? "";
  if (!/^redis:\/\/127\.0\.0\.1:\d+$/.test(url) && !/^redis:\/\/localhost:\d+$/.test(url)) {
    throw new Error("worker refused a non-loopback Redis URL");
  }
  return url;
}

function tokenReader(log: string[]): ReadOnlyChainProvider {
  return {
    async chainId() {
      log.push("chainId");
      return 4663;
    },
    async blockNumber() {
      log.push("blockNumber");
      return 100;
    },
    async getCode() {
      log.push("getCode");
      return "0x60806040";
    },
    async call() {
      log.push("call");
      return `0x${"0".repeat(64)}`;
    },
  };
}

async function main() {
  const command = process.argv[2];
  const url = loopbackUrl(process.env.DISCOVERY_ADMIT_TEST_REDIS_URL);
  const Redis = (await import("ioredis")).default;
  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    connectTimeout: 400,
  });
  client.on("error", () => undefined);
  await client.connect();
  const store = redisAdmissionStore(client);
  const env = {
    DISCOVERY_CA_CHAIN_LOOKUP: "1",
    DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW: process.env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW,
    DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW: process.env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW,
    DISCOVERY_RPC_ADMIT_MAX_CONCURRENT: process.env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT,
    DISCOVERY_RPC_ADMIT_WINDOW_MS: process.env.DISCOVERY_RPC_ADMIT_WINDOW_MS,
    DISCOVERY_RPC_ADMIT_LEASE_MS: process.env.DISCOVERY_RPC_ADMIT_LEASE_MS,
    DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS: process.env.DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS,
  };
  const skewedNow = process.env.DISCOVERY_ADMIT_TEST_NOW_MS;
  const nowMs = skewedNow ? () => Number(skewedNow) : Date.now;

  try {
    if (command === "admit") {
      const decision = await admitDiscoveryRpcLookup({ store, env, nowMs });
      process.stdout.write(`${JSON.stringify(decision)}\n`);
      if (decision.ok && process.env.DISCOVERY_ADMIT_TEST_HOLD_MS) {
        await new Promise((resolve) => setTimeout(resolve, Number(process.env.DISCOVERY_ADMIT_TEST_HOLD_MS)));
        if (process.env.DISCOVERY_ADMIT_TEST_RELEASE === "1") {
          await releaseDiscoveryRpcLookup({ store, env, lease: decision.lease });
        }
      }
      return;
    }
    if (command === "lookup") {
      const log: string[] = [];
      const identity = await identifySearchQuery({
        q: process.argv[3] ?? "0x1111111111111111111111111111111111111111",
        chainId: 4663,
        env,
        reader: tokenReader(log),
        clientId: process.env.DISCOVERY_ADMIT_TEST_CLIENT ?? "worker",
        admissionStore: store,
        nowMs,
      });
      process.stdout.write(`${JSON.stringify({ identity, rpc: log.length })}\n`);
      return;
    }
    throw new Error(`unknown worker command ${command}`);
  } finally {
    client.disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
