/**
 * Offline regression for Discovery writes that can outlive the writer session.
 * Uses an injected Prisma double. It does not open a database or RPC client.
 */
import assert from "node:assert/strict";
import { setDiscoveryDatabaseForTests } from "../lib/discovery/db";
import { persistV2LiquiditySnapshots } from "../lib/discovery/liquidity-evidence";
import { persistMarketEnrich, persistVenue } from "../lib/discovery/persist";
import { settleBeforeReleasingOwnership } from "../lib/discovery/on-demand";
import {
  CANONICAL_HISTORY_PRUNE_ENABLED,
} from "../lib/discovery/canonical-store";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import {
  DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION,
  WRITER_FENCING_MIGRATION_APPLIED,
  WriterFenceRequired,
  WriterFenceStale,
  allowDisposableDiscoveryWritesForTests,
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

function fencedDatabase(epoch: bigint, updates: { value: number }, order?: string[]): FenceDb {
  const db: FenceDb = {
    async $transaction(fn) {
      order?.push("transaction");
      const result = await fn(db);
      order?.push("commit");
      return result;
    },
    async $queryRaw() {
      order?.push("guard");
      return [{ epoch }];
    },
    discoveredMarket: {
      async update() {
        order?.push("update");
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
    const unfenced = { transactions: 0, updates: 0 };
    setDiscoveryDatabaseForTests({
      async $transaction() {
        unfenced.transactions += 1;
      },
      discoveredMarket: { async update() { unfenced.updates += 1; } },
    } as never);
    await assert.rejects(() => persistMarketEnrich(market), (error: unknown) => error instanceof WriterFenceRequired);
    assert.equal(unfenced.transactions, 0);
    assert.equal(unfenced.updates, 0);

    const staleUpdates = { value: 0 };
    setDiscoveryDatabaseForTests(fencedDatabase(5n, staleUpdates) as never);
    await assert.rejects(
      () => bindWriterFence(fence, () => persistMarketEnrich(market)),
      (error: unknown) => error instanceof WriterFenceStale,
    );
    assert.equal(staleUpdates.value, 0);

    const currentUpdates = { value: 0 };
    const order: string[] = [];
    setDiscoveryDatabaseForTests(fencedDatabase(4n, currentUpdates, order) as never);
    await bindWriterFence(fence, () => persistMarketEnrich(market));
    assert.equal(currentUpdates.value, 1);
    assert.deepEqual(order, ["transaction", "guard", "guard", "update", "guard", "guard", "commit"]);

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

    setDiscoveryDatabaseForTests(null);
    await assert.rejects(
      () => allowDisposableDiscoveryWritesForTests("approved"),
      (error: unknown) => error instanceof WriterFenceRequired,
    );
    const previousUrl = process.env.DISCOVERY_DATABASE_URL;
    const previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DISCOVERY_DATABASE_URL = "postgresql://dexomo_probe_fence:probe-only-secret@127.0.0.1:55440/dexomo_probe_fence16";
    process.env.DATABASE_URL = "postgresql://discovery_writer:secret@10.0.0.1:5432/pairfi_discovery";
    try {
      await assert.rejects(
        () => allowDisposableDiscoveryWritesForTests(DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION),
        /pairfi_discovery/,
      );
      process.env.DATABASE_URL = previousDatabaseUrl;
      process.env.DISCOVERY_DATABASE_URL = "postgresql://discovery_writer:secret@127.0.0.1:5432/pairfi_discovery";
      await assert.rejects(
        () => allowDisposableDiscoveryWritesForTests(DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION),
        /pairfi_discovery/,
      );
    } finally {
      if (previousUrl === undefined) delete process.env.DISCOVERY_DATABASE_URL;
      else process.env.DISCOVERY_DATABASE_URL = previousUrl;
      if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabaseUrl;
    }
    const hiddenUrls = ["DISCOVERY_DATABASE_URL", "DATABASE_URL", "AGENTS_DATABASE_URL", "PAIRFI_NATIVE_DATABASE_URL"] as const;
    const savedClientUrls = Object.fromEntries(hiddenUrls.map((name) => [name, process.env[name]]));
    for (const name of hiddenUrls) delete process.env[name];
    try {
      setDiscoveryDatabaseForTests({
        $queryRaw: async () => [{ name: "pairfi_discovery" }],
      } as never);
      await assert.rejects(
        () => allowDisposableDiscoveryWritesForTests(DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION),
        /pairfi_discovery/,
      );
      setDiscoveryDatabaseForTests({
        $queryRaw: async () => {
          throw new Error("offline");
        },
      } as never);
      await assert.rejects(
        () => allowDisposableDiscoveryWritesForTests(DISPOSABLE_DISCOVERY_WRITE_AUTHORIZATION),
        /cannot prove/,
      );
      const unmarked = { liquiditySnapshot: { upsert: async () => { throw new Error("snapshot wrote"); } } };
      await bindWriterFence(writerFenceFromClaim(4663, 1, 4n), async () => {
        await assert.rejects(
          () => persistV2LiquiditySnapshots(unmarked, []),
          (error: unknown) => error instanceof WriterFenceRequired,
        );
      });
    } finally {
      for (const name of hiddenUrls) {
        if (savedClientUrls[name] === undefined) delete process.env[name];
        else process.env[name] = savedClientUrls[name];
      }
    }
    await assert.rejects(() => persistMarketEnrich(market), (error: unknown) => error instanceof WriterFenceRequired);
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
