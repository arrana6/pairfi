/**
 * In-memory contract catalog guarded by the existing discovery writer fence.
 * A commit replaces the whole state or leaves it untouched. It does not write
 * DEX markets, assets, or the venue checkpoint.
 */
import type { WriterFence } from "@/lib/discovery/writer-fence";
import { WriterFenceRequired, WriterFenceStale, assertDiscoveryFencePresent, currentWriterFence } from "@/lib/discovery/writer-fence";
import {
  applyContractBlocks,
  emptyContractDiscoveryState,
  rewindContractBlocks,
  type ContractBlockObservation,
  type ContractDiscoveryState,
  type ContractMetadataEvidence,
} from "@/lib/discovery/contract-creation";

export class MemoryContractCatalog {
  acceptedEpoch: bigint = 1n;
  dexWrites = 0;
  private state: ContractDiscoveryState = emptyContractDiscoveryState();

  snapshot(): ContractDiscoveryState {
    return cloneState(this.state);
  }

  commit(fence: WriterFence, change: (draft: ContractDiscoveryState) => void): void {
    if (fence.chainId !== 4663 || fence.role !== "discovery-4663") {
      throw new WriterFenceRequired("Contract discovery refuses a fence outside chain 4663.");
    }
    if (fence.epoch !== this.acceptedEpoch) {
      throw new WriterFenceStale("Discovery fence changed before commit.");
    }
    const snapshot = cloneState(this.state);
    const draft = cloneState(this.state);
    try {
      change(draft);
      this.state = draft;
    } catch (error) {
      this.state = snapshot;
      throw error;
    }
  }
}

export async function commitContractDiscovery(input: {
  catalog: MemoryContractCatalog;
  blocks: readonly ContractBlockObservation[];
  metadata?: ReadonlyMap<string, ContractMetadataEvidence>;
}): Promise<ContractDiscoveryState> {
  const fence = requiredFence();
  input.catalog.commit(fence, (draft) => {
    applyContractBlocks(draft, input.blocks, input.metadata ?? new Map());
  });
  return input.catalog.snapshot();
}

export async function rewindContractDiscovery(input: {
  catalog: MemoryContractCatalog;
  ancestor: { number: bigint; hash: string };
  replacement: readonly ContractBlockObservation[];
  metadata?: ReadonlyMap<string, ContractMetadataEvidence>;
}): Promise<ContractDiscoveryState> {
  const fence = requiredFence();
  input.catalog.commit(fence, (draft) => {
    rewindContractBlocks(draft, input.ancestor, input.replacement, input.metadata ?? new Map());
  });
  return input.catalog.snapshot();
}

function requiredFence(): WriterFence {
  assertDiscoveryFencePresent();
  const fence = currentWriterFence();
  if (!fence) throw new WriterFenceRequired("Discovery writes require the current writer fence. Refusing to persist.");
  return fence;
}

function cloneState(state: ContractDiscoveryState): ContractDiscoveryState {
  return {
    contracts: state.contracts.map((row) => ({ ...row })),
    headers: state.headers.map((row) => ({ ...row })),
    cursor: { ...state.cursor },
  };
}
