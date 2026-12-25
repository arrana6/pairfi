/**
 * Provider-independent Discovery ingest types.
 *
 * Adapters emit normalized block records into staging. They never write
 * canonical tables. The fenced writer remains the sole canonical mutator.
 */

export const DISCOVERY_INGEST_CHAIN_ID = 4663;

export const INGEST_PROVIDER_IDS = [
  "alchemy-rpc",
  "quicknode-block-receipts",
  "goldsky-raw-blocks-logs",
  "graph-substreams",
  "drpc-rpc",
  "validation-cloud-rpc",
  "chainstack-rpc",
  "pinax-rpc",
  "pinax-substreams",
  "self-hosted-node",
] as const;

export const JSON_RPC_INGEST_PROVIDERS = [
  "alchemy-rpc",
  "drpc-rpc",
  "validation-cloud-rpc",
  "chainstack-rpc",
  "pinax-rpc",
  "self-hosted-node",
] as const;

export const SUBSTREAMS_INGEST_PROVIDERS = ["graph-substreams", "pinax-substreams"] as const;

export const STAGING_ONLY_PROVIDERS = [
  "goldsky-raw-blocks-logs",
  "graph-substreams",
  "pinax-substreams",
] as const;

export type IngestProviderId = (typeof INGEST_PROVIDER_IDS)[number];

export const INGEST_PROFILES = ["multi-provider", "alchemy-only", "alternative-provider", "self-hosted"] as const;
export type IngestProfile = (typeof INGEST_PROFILES)[number];

export const DATA_CAPABILITIES = [
  "historicalIngestion",
  "liveIngestion",
  "contractIdentification",
  "stateVerification",
  "tokenMetadata",
] as const;
export type DataCapability = (typeof DATA_CAPABILITIES)[number];

export type CapabilityAvailability = "available" | "fallback" | "unavailable" | "unprobed";

export type CapabilityDeclaration = {
  availability: CapabilityAvailability;
  /** Provider-neutral method used when this capability is served. */
  method: string;
  notes: string;
};

export type ProviderCapabilityContract = {
  provider: IngestProviderId;
  chainId: typeof DISCOVERY_INGEST_CHAIN_ID;
  receiptsPresent: boolean;
  emptyBlocks: boolean;
  archiveHeaders: CapabilityAvailability;
  proprietaryApis: Record<string, CapabilityAvailability>;
  capabilities: Record<DataCapability, CapabilityDeclaration>;
  limits: {
    getLogsMaxBlocks: bigint | null;
    cuPerSecond: number | null;
    monthlyCuCap: number | null;
    maxLogs: number;
  };
};

export type NormalizedLog = {
  address: string;
  topics: string[];
  data: string;
  logIndex: number;
  transactionHash: string;
  blockNumber: bigint;
  blockHash: string;
};

export type NormalizedTransaction = {
  hash: string;
  from: string;
  to: string | null;
};

export type NormalizedBlockRecord = {
  chainId: number;
  number: bigint;
  hash: string;
  parentHash: string;
  timestamp: bigint;
  logs: NormalizedLog[];
  transactions?: NormalizedTransaction[];
  receiptsPresent: boolean;
  source: IngestProviderId;
  deliveryId: string;
  observedAt: string;
};

export type CapabilityRouteResult =
  | { status: "available"; provider: IngestProviderId; method: string }
  | { status: "fallback"; provider: IngestProviderId; method: string; reason: string }
  | { status: "unavailable"; capability: DataCapability; reason: string };

export type IngestRoutingTable = Record<DataCapability, IngestProviderId>;

export type IngestCheckpoint = {
  lastBlock: bigint;
  safeBlock: bigint;
  hash: string;
};

export class DiscoveryIngestError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "DiscoveryIngestError";
    this.code = code;
  }
}
