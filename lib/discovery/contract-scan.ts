/**
 * Contract scan collection for an injected provider.
 * The production flag stays false. Callers pass enabled: true only in an
 * offline proof. A disabled call does not touch the provider.
 */
import { CONTRACT_DISCOVERY_INDEXER_ENABLED } from "@/lib/discovery/contract-creation";
import type { ContractBlockObservation, ContractMetadataEvidence, CreationReceipt, CreationTrace, FactoryCreationEvent } from "@/lib/discovery/contract-creation";

export type ContractScanProvider = {
  receipts(blockNumber: bigint): Promise<readonly CreationReceipt[] | null>;
  traces(blockNumber: bigint): Promise<readonly CreationTrace[] | null>;
  metadata?(address: string): Promise<ContractMetadataEvidence | null>;
  factoryEvents?(blockNumber: bigint): Promise<readonly FactoryCreationEvent[]>;
};

export async function collectContractBlock(input: {
  enabled?: boolean;
  chainId: number;
  number: bigint;
  hash: string;
  parentHash: string;
  provider: ContractScanProvider;
}): Promise<{
  calls: string[];
  observation: ContractBlockObservation | null;
  metadata: Map<string, ContractMetadataEvidence>;
  traceSupport: "not_requested" | "unavailable" | "present";
}> {
  const enabled = input.enabled ?? CONTRACT_DISCOVERY_INDEXER_ENABLED;
  if (!enabled) {
    return { calls: [], observation: null, metadata: new Map(), traceSupport: "not_requested" };
  }
  if (input.chainId !== 4663) throw new Error("Contract scan refuses a chain other than 4663.");
  const calls: string[] = [];
  calls.push("receipts");
  const receipts = await input.provider.receipts(input.number);
  if (receipts == null) {
    return { calls, observation: null, metadata: new Map(), traceSupport: "not_requested" };
  }
  calls.push("traces");
  let traces: readonly CreationTrace[] | null;
  try {
    traces = await input.provider.traces(input.number);
  } catch (error) {
    throw new Error(`Contract trace provider failed: ${error instanceof Error ? error.message : "unavailable"}`);
  }
  const factoryCalls = input.provider.factoryEvents ? "factoryEvents" : null;
  if (factoryCalls) calls.push(factoryCalls);
  const factoryEvents = input.provider.factoryEvents ? await input.provider.factoryEvents(input.number) : [];
  const observation: ContractBlockObservation = {
    chainId: 4663,
    number: input.number,
    hash: input.hash,
    parentHash: input.parentHash,
    receipts,
    traces,
    factoryEvents,
  };
  const metadata = new Map<string, ContractMetadataEvidence>();
  if (input.provider.metadata) {
    const addresses = new Set<string>();
    for (const receipt of receipts) if (receipt.contractAddress) addresses.add(receipt.contractAddress.toLowerCase());
    for (const trace of traces ?? []) if (trace.address) addresses.add(trace.address.toLowerCase());
    for (const event of factoryEvents) if (event.verified) addresses.add(event.contractAddress.toLowerCase());
    for (const address of addresses) {
      calls.push(`metadata:${address}`);
      const found = await input.provider.metadata(address);
      if (found) metadata.set(address, found);
    }
  }
  return { calls, observation, metadata, traceSupport: traces == null ? "unavailable" : "present" };
}
