/**
 * Offline V3 poller dry-run checks. No RPC, no database, no live poller.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encodeAbiParameters, toEventSelector, type Address, type Hex, type PublicClient } from "viem";
import { ROBINHOOD_V3_FACTORY_DOCUMENTED, USDG_ADDRESS } from "../lib/discovery/constants";
import { V3_POOL_CREATED_EVENT } from "../lib/discovery/events";
import { fetchV3RangeLogs } from "../lib/discovery/live";
import { MemoryDiscoveryStore } from "../lib/discovery/engine";
import {
  discoveryVenueRegistry,
  livePollerEnabled,
} from "../lib/discovery/venue-registry";
import { INGEST_RECEIVER_ACTIVATION_APPROVED, INGEST_STAGING_MIGRATION_APPLIED } from "../lib/discovery/ingest/controls";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED, LIVE_VENUE_IDS } from "../lib/discovery/writer-controls";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED } from "../lib/discovery/writer-commit-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import {
  V3_DRY_RUN_MAX_SPAN,
  V3_DRY_RUN_REQUEST_CAP,
  V3DryRunError,
  capDiscoveryClient,
  parseV3DryRunRange,
  resolveV3DryRunRequestCap,
  runV3PollerDryRun,
} from "../lib/discovery/v3-poller-dry-run";

const token0 = "0x00000000000000000000000000000000000000a1" as Address;
const token1 = USDG_ADDRESS;
const pool = "0x00000000000000000000000000000000000000b1" as Address;
const HASH = `0x${"11".repeat(32)}` as Hex;
const PARENT = `0x${"22".repeat(32)}` as Hex;

function word(value: bigint): Hex {
  return `0x${value.toString(16).padStart(64, "0")}` as Hex;
}
function topicAddress(value: Address): Hex {
  return `0x${value.toLowerCase().slice(2).padStart(64, "0")}` as Hex;
}

function createdLog() {
  return {
    address: ROBINHOOD_V3_FACTORY_DOCUMENTED,
    topics: [toEventSelector(V3_POOL_CREATED_EVENT), topicAddress(token0), topicAddress(token1), word(3000n)] as Hex[],
    data: encodeAbiParameters([{ type: "int24" }, { type: "address" }], [60, pool]),
    blockNumber: 10n,
    blockHash: HASH,
    transactionHash: `0x${"33".repeat(32)}` as Hex,
    logIndex: 0,
    transactionIndex: 0,
    removed: false,
  };
}

function mockClient(logs: ReturnType<typeof createdLog>[]): PublicClient {
  return {
    getChainId: async () => 4663,
    getLogs: async ({ address }: { address?: Address | Address[] }) => {
      if (address == null) return logs;
      const wanted = new Set((Array.isArray(address) ? address : [address]).map((value) => value.toLowerCase()));
      return logs.filter((log) => wanted.has(log.address.toLowerCase()));
    },
    getBlockReceipts: async () => [{ logs }],
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      hash: HASH,
      parentHash: PARENT,
      timestamp: 1_780_272_000n,
    }),
  } as unknown as PublicClient;
}

async function main() {
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(INGEST_STAGING_MIGRATION_APPLIED, false);
  assert.equal(INGEST_RECEIVER_ACTIVATION_APPROVED, false);
  assert.deepEqual(LIVE_VENUE_IDS, ["uniswap-v4", "uniswap-v2"]);
  const v3 = discoveryVenueRegistry().find((entry) => entry.venueId === "uniswap-v3");
  assert.equal(v3?.startBlock, null);
  assert.equal(v3?.startBlockEvidence, null);
  assert.equal(livePollerEnabled(v3!), false);

  assert.throws(() => parseV3DryRunRange([]), V3DryRunError);
  assert.throws(() => parseV3DryRunRange(["--from", "10", "--to", "20"]), /span above/);
  assert.deepEqual(parseV3DryRunRange(["--from", "10", "--to", "12"]), { from: 10n, to: 12n });
  assert.equal(V3_DRY_RUN_MAX_SPAN, 8n);
  assert.equal(V3_DRY_RUN_REQUEST_CAP, 24);
  const entry = readFileSync(new URL("./discovery-v3-poller-dry-run.ts", import.meta.url), "utf8");
  assert.match(entry, /import ["']dotenv\/config["']/);
  assert.match(entry, /createDiscoveryClient\(\)/);
  assert.doesNotMatch(entry, /ROBINHOOD_MAINNET_RPC_URL|PAIRFI_LIVE_RPC_URL|PUBLIC_RH_RPC/);
  assert.equal(resolveV3DryRunRequestCap(), 24);
  assert.equal(resolveV3DryRunRequestCap(1), 1);
  assert.equal(resolveV3DryRunRequestCap(100), 24);
  assert.throws(() => resolveV3DryRunRequestCap(0), /request cap/);

  const logs = [createdLog()];
  const fetched = await fetchV3RangeLogs(mockClient(logs), new MemoryDiscoveryStore(), 10n, 10n, true);
  assert.equal(fetched.logs.length, 1);

  let ticks = 0;
  const report = await runV3PollerDryRun({
    client: mockClient(logs),
    from: 10n,
    to: 10n,
    now: () => {
      ticks += 1;
      return ticks === 1 ? 1_000 : 1_250;
    },
  });
  assert.equal(report.wrote, false);
  assert.equal(report.livePoller, false);
  assert.equal(report.startBlock, null);
  assert.equal(report.logs, 1);
  assert.ok(report.requests >= 1);
  assert.ok(report.requests <= V3_DRY_RUN_REQUEST_CAP);
  assert.equal(report.elapsedMs, 250);
  assert.equal(report.blocksPerSec, 4);

  await assert.rejects(
    () => runV3PollerDryRun({ client: mockClient(logs), from: 10n, to: 10n, requestCap: 1 }),
    /hard request cap/,
  );
  const overrideClient = capDiscoveryClient(mockClient(logs), 100);
  for (let i = 0; i < V3_DRY_RUN_REQUEST_CAP; i += 1) await overrideClient.client.getChainId();
  await assert.rejects(async () => {
    await overrideClient.client.getChainId();
  }, /hard request cap of 24/);
  const oversized = await runV3PollerDryRun({ client: mockClient(logs), from: 10n, to: 10n, requestCap: 100 });
  assert.ok(oversized.requests <= V3_DRY_RUN_REQUEST_CAP);
  assert.equal(oversized.wrote, false);
  console.log("validate-discovery-v3-poller-dry-run: ok (offline, poller off, no writes)");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
