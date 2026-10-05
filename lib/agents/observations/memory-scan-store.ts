import { commitScanBatch, emptyScanState, priorFromState, rewindScanState, type ObservationScanState } from "@/lib/agents/observations/scan-state";
import { rewoundCursor, type ScanCursor } from "@/lib/agents/observations/scan-plan";
import type { TransferScanStore } from "@/lib/agents/observations/transfer-scan";

/** In-memory checkpoint store for tests and local dry runs. It never touches a chain. */
export function createMemoryScanStore(state: ObservationScanState = emptyScanState()): TransferScanStore & { snapshot(): ObservationScanState } {
  let current = state;
  return {
    snapshot: () => current,
    async getCursor(chainId, tokenAddress): Promise<ScanCursor | null> {
      const cursor = current.cursor;
      if (!cursor || cursor.chainId !== chainId || cursor.tokenAddress !== tokenAddress.toLowerCase()) return null;
      return cursor;
    },
    async rewind(chainId, tokenAddress, safeHead) {
      const cursor = current.cursor;
      if (!cursor) return;
      current = rewindScanState(current, chainId, tokenAddress, safeHead);
      current = { ...current, cursor: rewoundCursor(cursor, safeHead) };
    },
    async balancesFor(chainId, tokenAddress, wallets) {
      return priorFromState(current, chainId, tokenAddress, wallets);
    },
    async commit(input) {
      const committed = commitScanBatch(current, input);
      current = committed.state;
      return { inserted: committed.inserted };
    },
  };
}
