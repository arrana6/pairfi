/**
 * Offline regression for Discovery writes that can outlive the writer session.
 * Uses an injected Prisma double. It does not open a database or RPC client.
 */
import assert from "node:assert/strict";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { persistMarketEnrich, persistVenue } from "../lib/discovery/persist";
import { settleBeforeReleasingOwnership } from "../lib/discovery/on-demand";
import {
  CANONICAL_HISTORY_PRUNE_ENABLED,
} from "../lib/discovery/canonical-store";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceRequired,
  WriterFenceStale,
  bindWriterFence,
  requireDiscoveryFence,
  resetDiscoveryFenceForTests,
  writerFenceFromClaim,
} from "../lib/discovery/writer-fence";
import type { DiscoveryMarketRecord, DiscoveryVenueRecord } from "../lib/discovery/types";

const fence = writerFenceFromClaim(4663, 42, 4n);
const venue = { id: "venue" } as DiscoveryVenueRecord;
const market = { id: "market" } as DiscoveryMarketRecord;

type FenceDb = {
  $transaction: (fn: (tx: FenceDb) => Promise<unknown>) => Promise<unknown>;
  $queryRaw: () => Promise<Array<{ epoch: bigint }>>;
  discoveredMarket: { update: () => Promise<void> };
  marketVenue: { upsert: () => Promise<void> };
};

function fencedDatabase(epoch: bigint, updates: { value: number }): FenceDb {
  const db: FenceDb = {
    async $transaction(fn) {
      return fn(db);
    },
    async $queryRaw() {
      return [{ epoch }];
    },
    discoveredMarket: {
      async update() {
        updates.value += 1;
      },
    },
    marketVenue: {
      async upsert() {
        updates.value += 1;
      },
    },
  };
  return db;
}

async function main(): Promise<void> {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);
  assert.equal(CANONICAL_HISTORY_PRUNE_ENABLED, false);
  requireDiscoveryFence();
  try {
    const staleUpdates = { value: 0 };
    setDiscoveryDatabaseForTests(fencedDatabase(5n, staleUpdates) as never);
    await assert.rejects(
      () => bindWriterFence(fence, () => persistMarketEnrich(market)),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    assert.equal(staleUpdates.value, 0);

    const currentUpdates = { value: 0 };
    setDiscoveryDatabaseForTests(fencedDatabase(4n, currentUpdates) as never);
    await bindWriterFence(fence, () => persistMarketEnrich(market));
    assert.equal(currentUpdates.value, 1);

    const directUpdates = { value: 0 };
    setDiscoveryDatabaseForTests(fencedDatabase(4n, directUpdates) as never);
    await assert.rejects(
      () => bindWriterFence(fence, () => persistVenue(venue)),
      (error: unknown) => error instanceof WriterFenceRequired,
    );
    assert.equal(directUpdates.value, 0);

    let lateWrites = 0;
    const abandoned = await settleBeforeReleasingOwnership({
      timeoutMs: 20,
      fallback: 0,
      run: async (gate) => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        await gate.persist(async () => {
          lateWrites += 1;
        });
        return 1;
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(abandoned, 0);
    assert.equal(lateWrites, 0);

    let finished = false;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inflight = settleBeforeReleasingOwnership({
      timeoutMs: 20,
      fallback: 0,
      run: async (gate) => {
        await gate.persist(async () => {
          release();
          await new Promise((resolve) => setTimeout(resolve, 40));
          finished = true;
        });
        return 7;
      },
    });
    await entered;
    assert.equal(finished, false);
    assert.equal(await inflight, 7);
    assert.equal(finished, true);
  } finally {
    setDiscoveryDatabaseForTests(null);
    resetDiscoveryFenceForTests();
  }
  console.log("PASS discovery writes stay inside the fenced transaction");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
