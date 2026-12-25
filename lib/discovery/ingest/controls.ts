/**
 * Local ingest staging and receiver controls.
 *
 * Production staging migration and receiver activation stay false.
 * Disposable PostgreSQL tests may apply the staging SQL to an allowlisted
 * local database. These flags are not environment variables.
 */

export const INGEST_STAGING_MIGRATION_APPLIED = false;
export const INGEST_RECEIVER_ACTIVATION_APPROVED = false;

export function assertIngestStagingNotProductionApplied(): void {
  if (INGEST_STAGING_MIGRATION_APPLIED) {
    throw new Error("INGEST_STAGING_MIGRATION_APPLIED must stay false until a separate production approval.");
  }
}

export function assertIngestReceiverNotActivated(): void {
  if (INGEST_RECEIVER_ACTIVATION_APPROVED) {
    throw new Error("INGEST_RECEIVER_ACTIVATION_APPROVED must stay false until a separate production approval.");
  }
}
