/** Rules for moving DiscoveredSwap onto the same identity as DiscoverySwapReceipt.
 * The old (txHash, logIndex) unique stays until identityReady returns true.
 */

export type SwapIdentityRow = {
  chainId: number | null;
  marketChainId: number | null;
  txHash: string;
  logIndex: number;
};

export function backfillChain(row: SwapIdentityRow): number {
  if (row.marketChainId == null) throw new Error("DiscoveredSwap has no parent market chain.");
  if (row.chainId != null && row.chainId !== row.marketChainId) throw new Error("DiscoveredSwap chainId does not match its market.");
  return row.marketChainId;
}

/** True only after backfill: no null chain, no market mismatch, and no duplicate identity. */
export function identityReady(rows: SwapIdentityRow[]): boolean {
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.chainId == null || row.marketChainId == null || row.chainId !== row.marketChainId) return false;
    const key = `${row.chainId}:${row.txHash.toLowerCase()}:${row.logIndex}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export function mayDropUnscopedUnique(rows: SwapIdentityRow[]): boolean {
  try {
    return rows.length >= 0 && identityReady(rows);
  } catch {
    return false;
  }
}
