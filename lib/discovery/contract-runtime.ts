/**
 * Gated contract scan for one Discovery window.
 * The production flag stays false. A disabled call does not touch the provider.
 * Missing traces are persisted as incomplete coverage, never as exhaustive.
 * Receipt failures stop the contract prefix. They do not invent a cursor.
 */
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "@/lib/discovery/contract-creation";
import type { ContractBlockObservation, ContractMetadataEvidence, CreationReceipt, CreationTrace } from "@/lib/discovery/contract-creation";
import { rewindAndSave } from "@/lib/discovery/contract-pg";
import type { Sql } from "@/lib/discovery/contract-pg";

export const CONTRACT_SCAN_MAX_BLOCKS = 8;
export const CONTRACT_SCAN_ATTEMPTS = 2;
export const CONTRACT_SCAN_BUDGET_MS = 400;

/**
 * Next contract block to read. A missing receipt cursor starts at the venue
 * window. A stored receipt cursor resumes at the next missing receipt block,
 * even when the venue checkpoint is already further ahead.
 * This never writes the venue checkpoint into the contract cursor.
 */
export function contractCatchUpFrom(input: { lastReceiptBlock: bigint | null; venueFrom: bigint }): bigint {
  if (input.lastReceiptBlock == null) return input.venueFrom;
  const next = input.lastReceiptBlock + 1n;
  return next < input.venueFrom ? next : input.venueFrom;
}

/** Disabled flag returns before any database read. */
export async function storedContractReceiptBlock(
  enabled: boolean = CONTRACT_DISCOVERY_INDEXER_ENABLED,
  read: () => Promise<bigint | null> = async () => null,
): Promise<bigint | null> {
  if (!enabled) return null;
  return read();
}

export type ContractRuntimeHeader = { number: bigint; hash: string; parentHash: string };

export type ContractRuntimeProvider = {
  receipts(blockNumber: bigint): Promise<readonly CreationReceipt[] | null>;
  traces(blockNumber: bigint): Promise<readonly CreationTrace[] | null>;
  metadata?(address: string): Promise<ContractMetadataEvidence | null>;
};

export type ContractWindowScan = {
  enabled: boolean;
  calls: string[];
  blocks: ContractBlockObservation[];
  metadata: Map<string, ContractMetadataEvidence>;
  status: "skipped" | "persisted" | "incomplete";
  reason: string | null;
  scannedThrough: bigint | null;
};

export async function collectIndexerContractWindow(input: {
  enabled?: boolean;
  chainId: number;
  headers: readonly ContractRuntimeHeader[];
  provider?: ContractRuntimeProvider;
  now?: () => number;
}): Promise<ContractWindowScan> {
  const enabled = input.enabled ?? CONTRACT_DISCOVERY_INDEXER_ENABLED;
  const empty: ContractWindowScan = {
    enabled,
    calls: [],
    blocks: [],
    metadata: new Map(),
    status: "skipped",
    reason: null,
    scannedThrough: null,
  };
  if (!enabled) return empty;
  if (input.chainId !== 4663) throw new Error("Contract scan refuses a chain other than 4663.");
  if (!input.provider) throw new Error("Contract scan requires an injected provider while enabled.");
  const now = input.now ?? Date.now;
  const ordered = [...input.headers].sort((a, b) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
  const limited = ordered.slice(0, CONTRACT_SCAN_MAX_BLOCKS);
  const calls: string[] = [];
  const blocks: ContractBlockObservation[] = [];
  const metadata = new Map<string, ContractMetadataEvidence>();
  let reason: string | null = ordered.length > limited.length ? "block-budget" : null;
  for (const header of limited) {
    const receipts = await retryReceipts(input.provider, header.number, calls, now);
    if (receipts == null) {
      reason = "receipts-unavailable";
      break;
    }
    const traces = await retryTraces(input.provider, header.number, calls, now);
    if (traces == null && reason == null) reason = "traces-missing";
    const observation: ContractBlockObservation = {
      chainId: 4663,
      number: header.number,
      hash: header.hash,
      parentHash: header.parentHash,
      receipts,
      traces,
      factoryEvents: [],
    };
    blocks.push(observation);
    if (input.provider.metadata) {
      const addresses = new Set<string>();
      for (const receipt of receipts) if (receipt.contractAddress) addresses.add(receipt.contractAddress.toLowerCase());
      for (const trace of traces ?? []) if (trace.address) addresses.add(trace.address.toLowerCase());
      for (const address of addresses) {
        calls.push(`metadata:${address}`);
        try {
          const found = await input.provider.metadata(address);
          if (found) metadata.set(address, found);
        } catch {
          calls.push(`metadata-failed:${address}`);
        }
      }
    }
  }
  return {
    enabled: true,
    calls,
    blocks,
    metadata,
    status: reason == null && blocks.length === ordered.length ? "persisted" : "incomplete",
    reason,
    scannedThrough: blocks.at(-1)?.number ?? null,
  };
}

export async function rewindContractsIfEnabled(
  sql: Sql,
  epoch: bigint,
  ancestor: { number: bigint; hash: string },
  enabled: boolean = CONTRACT_DISCOVERY_INDEXER_ENABLED,
): Promise<void> {
  if (!enabled) return;
  await rewindAndSave(sql, epoch, ancestor, []);
}

async function retryReceipts(
  provider: ContractRuntimeProvider,
  number: bigint,
  calls: string[],
  now: () => number,
): Promise<readonly CreationReceipt[] | null> {
  for (let attempt = 1; attempt <= CONTRACT_SCAN_ATTEMPTS; attempt += 1) {
    calls.push(`receipts:${number}:${attempt}`);
    const started = now();
    try {
      const value = await provider.receipts(number);
      if (now() - started > CONTRACT_SCAN_BUDGET_MS) continue;
      return value;
    } catch {
      // The next attempt is the bound. A final failure leaves this block off the cursor.
    }
  }
  return null;
}

async function retryTraces(
  provider: ContractRuntimeProvider,
  number: bigint,
  calls: string[],
  now: () => number,
): Promise<readonly CreationTrace[] | null> {
  for (let attempt = 1; attempt <= CONTRACT_SCAN_ATTEMPTS; attempt += 1) {
    calls.push(`traces:${number}:${attempt}`);
    const started = now();
    try {
      const value = await provider.traces(number);
      if (now() - started > CONTRACT_SCAN_BUDGET_MS) continue;
      return value;
    } catch (error) {
      const timedOut = now() - started > CONTRACT_SCAN_BUDGET_MS || (error instanceof Error && /timeout/i.test(error.message));
      if (!timedOut && attempt < CONTRACT_SCAN_ATTEMPTS) continue;
      if (attempt === CONTRACT_SCAN_ATTEMPTS) return null;
    }
  }
  return null;
}
