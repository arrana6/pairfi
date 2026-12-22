/**
 * Offline writer-lineage check. Reads this tree only.
 * Does not open PostgreSQL, RPC, or another worktree.
 * Confirms the consolidated writer does not mutate the retained production
 * tables, and that every Discovery entry still refuses before the database.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "../lib/discovery/writer-controls";
import { WRITER_COMMIT_FENCE_MIGRATION_APPLIED, WRITER_COMMIT_FENCE_PRODUCTION_SQL } from "../lib/discovery/writer-commit-fence";
import { WRITER_FENCING_MIGRATION_APPLIED } from "../lib/discovery/writer-fence";

const retained = [
  "CanonicalRecovery",
  "DiscoverySwapReceipt",
  "DiscoveryHistoryGap",
  "DiscoveryCoverageSpan",
];

const writerSources = [
  "indexer/discovery/index.ts",
  "indexer/discovery/backfill.ts",
  "indexer/discovery/shard.ts",
  "indexer/discovery/replay.ts",
  "indexer/discovery/historical-metrics.ts",
  "lib/discovery/persist.ts",
  "lib/discovery/live-storage.ts",
  "lib/discovery/canonical-store.ts",
  "lib/discovery/canonical-rewind.ts",
  "lib/discovery/canonical-recovery.ts",
  "lib/discovery/storage.ts",
  "lib/discovery/historical-store.ts",
  "lib/discovery/historical-metric-store.ts",
  "lib/discovery/writer-fence.ts",
  "lib/discovery/writer-startup.ts",
];

function read(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

function main(): void {
  assert.equal(WRITER_FENCING_MIGRATION_APPLIED, false);
  assert.equal(WRITER_COMMIT_FENCE_MIGRATION_APPLIED, false);
  assert.equal(LIVE_PRODUCTION_ACTIVATION_APPROVED, false);

  for (const path of [
    "lib/discovery/receipts.ts",
    "lib/discovery/canonical-reorg.ts",
    "lib/discovery/coverage.ts",
    "lib/indexer/recovery-store.ts",
  ]) {
    assert.equal(existsSync(new URL(`../${path}`, import.meta.url)), false, `${path} belongs to the earlier writer lineage`);
  }

  for (const path of [
    "indexer/discovery/index.ts",
    "indexer/discovery/backfill.ts",
    "indexer/discovery/shard.ts",
    "indexer/discovery/replay.ts",
    "indexer/discovery/historical-metrics.ts",
  ]) {
    const source = read(path);
    assert.match(source, /bootDiscoveryWriter/);
    assert.doesNotMatch(source, /ensureCoverageTable|recordCoverageSpan|openCanonicalRecovery|applyDiscoveryReceipts/);
  }

  for (const path of writerSources) {
    const source = read(path);
    for (const table of retained) {
      assert.doesNotMatch(
        source,
        new RegExp(`(INSERT INTO|UPDATE|DELETE FROM)\\s+"${table}"`),
        `${path} must not mutate ${table}`,
      );
    }
    assert.doesNotMatch(source, /discoverySwapReceipt|discoveryHistoryGap|canonicalRecovery/);
    assert.doesNotMatch(source, /prisma\.discoveryIndexerState\.upsert/);
  }

  assert.match(read("lib/discovery/persist.ts"), /from "@\/lib\/discovery\/db"/);
  assert.match(read("lib/discovery/canonical-store.ts"), /"blockTimestamp"/);
  assert.match(read("lib/discovery/historical-store.ts"), /INSERT INTO "HistoricalV2Event"/);
  assert.match(read("lib/discovery/historical-metric-store.ts"), /INSERT INTO "HistoricalV2MetricBucket"/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /CanonicalRecovery/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /DiscoverySwapReceipt/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /DiscoveryHistoryGap/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /DiscoveryCoverageSpan/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /retained privileges must be SELECT only/);
  assert.match(WRITER_COMMIT_FENCE_PRODUCTION_SQL, /does not hold advisory lock \(4663, 910001\)/);
  console.log("PASS writer lineage: consolidated entries stay gated, retained tables stay unwritten, commit fence keeps SELECT-only revoke");
}

main();
