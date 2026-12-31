/**
 * Read-safe history helpers for Discovery status.
 *
 * Status and catalog reads import these constants only. They must not import
 * backfill.ts, which pulls the live writer, engine, and fence modules.
 */
export const CATALOG_TARGET_VENUE = "catalog-target";

export function historyScanComplete(checkpoint: { lastBlock: bigint } | undefined, cap: bigint): boolean {
  if (!checkpoint) return false;
  return checkpoint.lastBlock + 1n >= cap;
}
