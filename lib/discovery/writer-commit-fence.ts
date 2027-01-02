/**
 * Deferred commit fence. Not applied to any production database.
 * WRITER_FENCING_MIGRATION_APPLIED stays false, and this flag stays false.
 * Disposable tests may execute WRITER_COMMIT_FENCE_SQL after setting
 * dexomo.commit_fence_confirm. That file refuses pairfi_discovery.
 * WRITER_COMMIT_FENCE_PRODUCTION_SQL is the separate future migration.
 * The writer process does not execute either file.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const WRITER_COMMIT_FENCE_MIGRATION_APPLIED = false;

function loadDiscoverySql(name: string): string {
  return readFileSync(join(process.cwd(), "docs/discovery", name), "utf8");
}

export const WRITER_COMMIT_FENCE_SQL = loadDiscoverySql("discovery-writer-commit-fence-v1.sql");

export const WRITER_COMMIT_FENCE_PRODUCTION_SQL = loadDiscoverySql("discovery-writer-commit-fence-v1-production.sql");
