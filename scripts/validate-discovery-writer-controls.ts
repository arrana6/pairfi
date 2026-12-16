/**
 * Offline live-writer control integration.
 * No production database and no Robinhood RPC.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PublicClient } from "viem";

import { startLiveStores, type LiveCatalogReader } from "../lib/discovery/live-catalog";
import { canonicalJournal } from "../lib/discovery/canonical-journal";
import { CanonicalAdvanceRefused } from "../lib/discovery/canonical-advance";
import { CANONICAL_HISTORY_PRUNE_ENABLED } from "../lib/discovery/canonical-store";
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "../lib/discovery/contract-creation";
import { DISCOVERY_HEAD_PUBLICATION_ENABLED } from "../lib/discovery/head-publication";
import { caChainLookupEnabled } from "../lib/discovery/ca-chain-lookup";
import type { DiscoveryCheckpoint } from "../lib/discovery/types";
import { WriterFenceStale } from "../lib/discovery/writer-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";
import { WriterLockLost } from "../lib/discovery/writer-lock";
import {
  LIVE_PRODUCTION_ACTIVATION_APPROVED,
  resolveLiveWriterControls,
  type LiveWriterControls,
} from "../lib/discovery/writer-controls";
import { runLiveIndexer, startDiscoveryIndexer, type LiveIndexerIo, type LiveVenueRun } from "../indexer/discovery/index";

const HASH = `0x${"11".repeat(32)}`;
const PARENT = `0x${"22".repeat(32)}`;

function source(): string {
  return readFileSync(new URL("../indexer/discovery/index.ts", import.meta.url), "utf8");
}

function checkpoint(venueId: "uniswap-v2" | "uniswap-v4", block: bigint): DiscoveryCheckpoint {
  return {
    id: `4663:${venueId}`,
    chainId: 4663,
    venueId,
    lastBlock: block,
    safeBlock: block,
    startBlock: 1n,
  };
}

function client(head: bigint): PublicClient {
  return {
    getChainId: async () => 4663,
    getBlockNumber: async () => head,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      hash: HASH,
      parentHash: PARENT,
      timestamp: 1_700_000_000n,
    }),
  } as PublicClient;
}

function controls(extra: Record<string, string>): LiveWriterControls {
  return resolveLiveWriterControls({ ROBINHOOD_CHAIN_ID: "4663", ...extra });
}

async function runOnce(input: {
  controls: LiveWriterControls;
  head: bigint;
  checkpoints: Partial<Record<"uniswap-v2" | "uniswap-v4", DiscoveryCheckpoint>>;
  endBlock?: bigint | null;
  confirmations?: bigint;
  reorg?: boolean;
  logs?: number;
  fail?: "lock" | "fence" | "canonical" | "rpc" | "db";
  observed?: { fetches: number; sleeps: number; persisted: number };
}): Promise<{ runs: LiveVenueRun[]; ranges: Array<{ venueId: string; from: bigint; to: bigint }>; persisted: number; sleeps: number }> {
  const ranges: Array<{ venueId: string; from: bigint; to: bigint }> = [];
  let persisted = 0;
  let sleeps = 0;
  let assessed = 0;
  const reader: LiveCatalogReader = {
    markets: async () => [],
    assets: async () => [],
    quoteReference: async () => [],
    checkpoint: async (venue) => input.checkpoints[venue],
  };
  const io: LiveIndexerIo = {
    startStores: (chainId) => startLiveStores(chainId, reader),
    endBlock: input.endBlock,
    confirmations: input.confirmations ?? 1n,
    sleep: async () => {
      sleeps += 1;
      if (input.observed) input.observed.sleeps += 1;
      throw new Error("bounded writer polled");
    },
    assess: async (assessedInput) => {
      assessed += 1;
      if (input.fail === "canonical") throw new CanonicalAdvanceRefused("unverified");
      if (input.reorg && assessed === 1) return { rewound: true, ancestor: assessedInput.from, record: [] };
      return {
        rewound: false,
        ancestor: null,
        record: [{ number: assessedInput.to, hash: HASH, parentHash: PARENT, timestamp: null }],
      };
    },
    fetchRange: async (venueId, _client, _store, from, to) => {
      if (input.observed) input.observed.fetches += 1;
      if (input.fail === "rpc") throw Object.assign(new Error("upstream timeout"), { code: "ETIMEDOUT" });
      ranges.push({ venueId, from, to });
      return { from, to, logs: [], timestamps: new Map(), getLogsMs: 0, timestampsMs: 0 };
    },
    ingestRange: async () => input.logs ?? 0,
    persist: async (_engine, store, next) => {
      if (input.fail === "fence") throw new WriterFenceStale("stale fence");
      if (input.fail === "db") throw Object.assign(new Error("can't reach database server"), { code: "P1001" });
      persisted += 1;
      if (input.observed) input.observed.persisted += 1;
      store.upsertCheckpoint({ ...next, safeBlock: next.lastBlock });
    },
  };
  canonicalJournal.reset();
  const runs = await runLiveIndexer(
    client(input.head),
    async () => {
      if (input.fail === "lock") throw new WriterLockLost("lock lost");
    },
    input.controls,
    io,
  );
  return { runs, ranges, persisted, sleeps };
}

async function main() {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(CANONICAL_HISTORY_PRUNE_ENABLED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(CONTRACT_DISCOVERY_INDEXER_ENABLED, false);
  assert.equal(DISCOVERY_HEAD_PUBLICATION_ENABLED, false);
  assert.equal(caChainLookupEnabled({}), false);

  const entry = source();
  const start = entry.indexOf("export async function startDiscoveryIndexer");
  const loop = entry.indexOf("export async function runLiveIndexer");
  const region = entry.slice(start, loop);
  const resolveAt = region.indexOf("resolveLiveWriterControls(process.env)");
  const gateAt = region.indexOf("assertLiveProductionActivation(controls)");
  const bootAt = region.indexOf("bootDiscoveryWriter");
  const clientAt = region.indexOf("createDiscoveryClient");
  assert.ok(resolveAt >= 0 && resolveAt < gateAt && gateAt < bootAt && bootAt < clientAt);
  assert.match(entry, /const venues = controls\.venues/);
  assert.match(entry, /beginIndexingWindow/);
  assert.match(entry, /if \(cap != null && to > cap\) to = cap/);

  const saved = {
    venues: process.env.DISCOVERY_VENUES,
    windows: process.env.DISCOVERY_MAX_WINDOWS,
    recovery: process.env.DISCOVERY_RECOVERY,
    end: process.env.DISCOVERY_END_BLOCK,
    chain: process.env.ROBINHOOD_CHAIN_ID,
  };
  const restore = () => {
    for (const [key, value] of Object.entries({
      DISCOVERY_VENUES: saved.venues,
      DISCOVERY_MAX_WINDOWS: saved.windows,
      DISCOVERY_RECOVERY: saved.recovery,
      DISCOVERY_END_BLOCK: saved.end,
      ROBINHOOD_CHAIN_ID: saved.chain,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    let opened = 0;
    const hooks = {
      createClient: () => {
        opened += 1;
        throw new Error("RPC client constructed");
      },
      connect: async () => {
        opened += 1;
        throw new Error("database connection attempted");
      },
    };
    process.env.DISCOVERY_VENUES = "uniswap-v3";
    await assert.rejects(() => startDiscoveryIndexer(hooks), /Invalid Discovery venue/);
    delete process.env.DISCOVERY_VENUES;
    delete process.env.DISCOVERY_MAX_WINDOWS;
    delete process.env.DISCOVERY_RECOVERY;
    await assert.rejects(() => startDiscoveryIndexer(hooks), /separate production activation approval/);
    process.env.DISCOVERY_VENUES = "uniswap-v2,uniswap-v4";
    process.env.DISCOVERY_MAX_WINDOWS = "1";
    await assert.rejects(() => startDiscoveryIndexer(hooks), /exactly one venue/);
    process.env.DISCOVERY_RECOVERY = "1";
    process.env.DISCOVERY_VENUES = "uniswap-v2";
    delete process.env.DISCOVERY_MAX_WINDOWS;
    await assert.rejects(() => startDiscoveryIndexer(hooks), /requires DISCOVERY_MAX_WINDOWS/);
    process.env.ROBINHOOD_CHAIN_ID = "46630";
    process.env.DISCOVERY_MAX_WINDOWS = "1";
    await assert.rejects(() => startDiscoveryIndexer(hooks), /chain 4663/);
    assert.equal(opened, 0);

    const one = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
      head: 122_200_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 122_046_236n) },
      logs: 4,
    });
    assert.equal(one.runs.length, 1);
    assert.equal(one.runs[0]?.venueId, "uniswap-v2");
    assert.equal(one.runs[0]?.attempts, 1);
    assert.equal(one.runs[0]?.completed, 1);
    assert.equal(one.runs[0]?.stop, "max_windows_reached");
    assert.equal(one.ranges.length, 1);
    assert.equal(one.ranges[0]?.from, 122_046_237n);
    assert.ok((one.ranges[0]?.to ?? 0n) - (one.ranges[0]?.from ?? 0n) + 1n > 1n);
    assert.notEqual(one.ranges[0]?.from, 122_049_283n);
    assert.equal(one.persisted, 1);
    assert.equal(one.sleeps, 0);

    const emptyObserved = { fetches: 0, sleeps: 0, persisted: 0 };
    const empty = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v4", DISCOVERY_MAX_WINDOWS: "1" }),
      head: 122_000_000n,
      checkpoints: { "uniswap-v4": checkpoint("uniswap-v4", 121_787_235n) },
      logs: 0,
      observed: emptyObserved,
    });
    assert.equal(empty.ranges[0]?.from, 121_787_236n);
    assert.equal(empty.runs[0]?.attempts, 1);
    assert.equal(empty.runs[0]?.completed, 1);
    assert.equal(empty.persisted, 1);
    assert.equal(empty.sleeps, 0);
    assert.equal(emptyObserved.fetches, 1);

    const rpcObserved = { fetches: 0, sleeps: 0, persisted: 0 };
    const rpcError = Object.assign(new Error("upstream timeout"), { code: "ETIMEDOUT" });
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 122_200_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 122_046_236n) },
        fail: "rpc",
        observed: rpcObserved,
      }),
      (error: unknown) => error instanceof Error && error.message === rpcError.message,
    );
    assert.equal(rpcObserved.fetches, 1);
    assert.equal(rpcObserved.persisted, 0);
    assert.equal(rpcObserved.sleeps, 0);

    const dbObserved = { fetches: 0, sleeps: 0, persisted: 0 };
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 122_200_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 122_046_236n) },
        fail: "db",
        observed: dbObserved,
      }),
      (error: unknown) => error instanceof Error && (error as { code?: string }).code === "P1001",
    );
    assert.equal(dbObserved.fetches, 1);
    assert.equal(dbObserved.persisted, 0);
    assert.equal(dbObserved.sleeps, 0);

    process.env.DISCOVERY_END_BLOCK = "100";
    const bounded = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "5" }),
      head: 5_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 90n) },
      confirmations: 1n,
    });
    delete process.env.DISCOVERY_END_BLOCK;
    assert.equal(bounded.runs[0]?.attempts, 1);
    assert.equal(bounded.runs[0]?.stop, "end_block_reached");
    assert.equal(bounded.ranges[0]?.from, 91n);
    assert.equal(bounded.ranges[0]?.to, 100n);
    assert.ok((bounded.ranges[0]?.to ?? 0n) > (bounded.ranges[0]?.from ?? 0n));
    assert.equal(bounded.sleeps, 0);

    const reorg = await runOnce({
      controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
      head: 1_000n,
      checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
      reorg: true,
    });
    assert.equal(reorg.runs[0]?.attempts, 1);
    assert.equal(reorg.runs[0]?.completed, 0);
    assert.equal(reorg.persisted, 0);
    assert.equal(reorg.runs[0]?.stop, "max_windows_reached");
    assert.equal(reorg.sleeps, 0);

    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 1_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
        fail: "lock",
      }),
      (error: unknown) => error instanceof WriterLockLost,
    );
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 1_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
        fail: "fence",
      }),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    await assert.rejects(
      () => runOnce({
        controls: controls({ DISCOVERY_VENUES: "uniswap-v2", DISCOVERY_MAX_WINDOWS: "1" }),
        head: 1_000n,
        checkpoints: { "uniswap-v2": checkpoint("uniswap-v2", 10n) },
        fail: "canonical",
      }),
      (error: unknown) => error instanceof CanonicalAdvanceRefused,
    );
  } finally {
    restore();
    canonicalJournal.reset();
  }

  console.log("PASS live writer controls stay bounded and fail closed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
