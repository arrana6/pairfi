/**
 * Deferred commit fence. Not applied to any production database.
 * WRITER_FENCING_MIGRATION_APPLIED stays false, and this flag stays false.
 * Disposable tests may execute WRITER_COMMIT_FENCE_SQL after setting
 * dexomo.commit_fence_confirm. That file refuses pairfi_discovery.
 * WRITER_COMMIT_FENCE_PRODUCTION_SQL is the separate future migration.
 * The writer process does not execute either file.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const WRITER_COMMIT_FENCE_MIGRATION_APPLIED = false;

const discoveryDocs = join(dirname(fileURLToPath(import.meta.url)), "../../docs/discovery");

export const WRITER_COMMIT_FENCE_SQL = readFileSync(
  join(discoveryDocs, "discovery-writer-commit-fence-v1.sql"),
  "utf8",
);

export const WRITER_COMMIT_FENCE_PRODUCTION_SQL = readFileSync(
  join(discoveryDocs, "discovery-writer-commit-fence-v1-production.sql"),
  "utf8",
);
