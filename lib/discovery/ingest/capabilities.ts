/**
 * Explicit provider capability contracts.
 *
 * Availability is limited to previously accepted dashboard or writer facts,
 * plus provider-neutral RPC methods. Unprobed paid ranges stay unprobed.
 * Missing coverage is reported unavailable. It is not fabricated.
 */
import { ALCHEMY_FREE_CU_PER_MONTH, ALCHEMY_FREE_CU_PER_SECOND, ALCHEMY_FREE_GETLOGS_BLOCKS } from "../writer-rpc";
import type {
  CapabilityAvailability,
  DataCapability,
  IngestProviderId,
  ProviderCapabilityContract,
} from "./types";
import { DATA_CAPABILITIES, DISCOVERY_INGEST_CHAIN_ID } from "./types";

const MAX_LOGS = 10_000;

function cap(
  availability: CapabilityAvailability,
  method: string,
  notes: string,
): ProviderCapabilityContract["capabilities"][DataCapability] {
  return { availability, method, notes };
}

export const ALCHEMY_RPC_CONTRACT: ProviderCapabilityContract = {
  provider: "alchemy-rpc",
  chainId: DISCOVERY_INGEST_CHAIN_ID,
  receiptsPresent: true,
  emptyBlocks: true,
  archiveHeaders: "unprobed",
  proprietaryApis: {
    alchemy_getAssetTransfers: "unavailable",
    alchemy_getTokenMetadata: "unavailable",
  },
  capabilities: {
    historicalIngestion: cap(
      "available",
      "eth_getLogs+eth_getBlockByNumber",
      "Supported writer polling path. Free default remains 10-block getLogs until an explicit capability setting is approved.",
    ),
    liveIngestion: cap(
      "available",
      "eth_getLogs+eth_getBlockByNumber",
      "Optimized RPC polling remains a supported live method. Stay-live on Free 300 CU/s is not claimed.",
    ),
    contractIdentification: cap(
      "fallback",
      "eth_getLogs+eth_getCode",
      "No Alchemy proprietary contract API is required. Factory logs plus bytecode reads are the provider-neutral path.",
    ),
    stateVerification: cap(
      "available",
      "eth_getBlockByNumber+eth_call",
      "Headers, V2 getReserves, and V4 StateView reads stay on dedicated DISCOVERY_RPC_URL.",
    ),
    tokenMetadata: cap(
      "fallback",
      "eth_call",
      "alchemy_getTokenMetadata is not a Discovery dependency. ERC-20 eth_call is the provider-neutral fallback.",
    ),
  },
  limits: {
    getLogsMaxBlocks: ALCHEMY_FREE_GETLOGS_BLOCKS,
    cuPerSecond: ALCHEMY_FREE_CU_PER_SECOND,
    monthlyCuCap: ALCHEMY_FREE_CU_PER_MONTH,
    maxLogs: MAX_LOGS,
  },
};

export const QUICKNODE_BLOCK_RECEIPTS_CONTRACT: ProviderCapabilityContract = {
  provider: "quicknode-block-receipts",
  chainId: DISCOVERY_INGEST_CHAIN_ID,
  receiptsPresent: true,
  emptyBlocks: true,
  archiveHeaders: "unprobed",
  proprietaryApis: {
    quicknodeStreams: "unprobed",
  },
  capabilities: {
    historicalIngestion: cap(
      "unprobed",
      "block-with-receipts",
      "Block with Receipts is listed. Historical backfill range, credits, and RPC getLogs were not live-probed.",
    ),
    liveIngestion: cap(
      "unavailable",
      "block-with-receipts",
      "Dashboard lists Robinhood Mainnet Block with Receipts. The stream remains unauthorized, so live ingestion is unavailable.",
    ),
    contractIdentification: cap(
      "fallback",
      "receipt-logs+verification-rpc",
      "Streams do not identify contracts. Factory or PoolManager logs plus verification RPC are required.",
    ),
    stateVerification: cap(
      "unavailable",
      "none",
      "Block with Receipts does not serve getReserves or StateView. State verification stays on DISCOVERY_RPC_URL.",
    ),
    tokenMetadata: cap(
      "unavailable",
      "none",
      "Block with Receipts does not serve ERC-20 metadata. Metadata stays on verification RPC eth_call.",
    ),
  },
  limits: {
    getLogsMaxBlocks: null,
    cuPerSecond: null,
    monthlyCuCap: null,
    maxLogs: MAX_LOGS,
  },
};

export const GOLDSKY_RAW_BLOCKS_LOGS_CONTRACT: ProviderCapabilityContract = {
  provider: "goldsky-raw-blocks-logs",
  chainId: DISCOVERY_INGEST_CHAIN_ID,
  receiptsPresent: false,
  emptyBlocks: true,
  archiveHeaders: "unprobed",
  proprietaryApis: {
    goldskyErc20Transfers: "unavailable",
    goldskyPipeline: "unprobed",
  },
  capabilities: {
    historicalIngestion: cap(
      "unprobed",
      "raw-blocks+raw-logs",
      "Raw Blocks and raw_logs 1.1.0 are listed. No pipeline is authorized. Historical density was not measured.",
    ),
    liveIngestion: cap(
      "unavailable",
      "raw-blocks+raw-logs",
      "Both datasets are listed. The pipeline remains unauthorized, so live ingestion is unavailable. Raw Logs alone omit empty blocks.",
    ),
    contractIdentification: cap(
      "fallback",
      "raw-logs+verification-rpc",
      "Goldsky ERC-20 transfers are not V2/V3/V4 coverage. Contract identification uses venue logs plus verification RPC.",
    ),
    stateVerification: cap(
      "unavailable",
      "none",
      "Raw logs are not verified liquidity. StateView and getReserves stay on DISCOVERY_RPC_URL.",
    ),
    tokenMetadata: cap(
      "unavailable",
      "none",
      "Raw Blocks and Raw Logs do not serve token metadata.",
    ),
  },
  limits: {
    getLogsMaxBlocks: null,
    cuPerSecond: null,
    monthlyCuCap: null,
    maxLogs: MAX_LOGS,
  },
};

export const GRAPH_SUBSTREAMS_CONTRACT: ProviderCapabilityContract = {
  provider: "graph-substreams",
  chainId: DISCOVERY_INGEST_CHAIN_ID,
  receiptsPresent: false,
  emptyBlocks: true,
  archiveHeaders: "unprobed",
  proprietaryApis: {
    graphSubstreams: "unprobed",
    graphHostedSink: "unavailable",
    graphTokenApi: "unavailable",
  },
  capabilities: {
    historicalIngestion: cap(
      "unprobed",
      "substreams-filtered-blocks",
      "Robinhood Substreams EXTENDED is listed. No stream, sink, or hosted store is authorized. Historical completeness was not measured.",
    ),
    liveIngestion: cap(
      "unavailable",
      "substreams-filtered-blocks",
      "The stream remains unauthorized, so live ingestion is unavailable.",
    ),
    contractIdentification: cap(
      "fallback",
      "filtered-venue-logs+verification-rpc",
      "Substreams output is not contract proof. Venue creation logs plus verification RPC are required.",
    ),
    stateVerification: cap(
      "unavailable",
      "none",
      "Substreams does not serve getReserves or StateView. State verification stays on DISCOVERY_RPC_URL.",
    ),
    tokenMetadata: cap(
      "unavailable",
      "none",
      "Substreams does not serve ERC-20 metadata. Metadata stays on verification RPC eth_call.",
    ),
  },
  limits: {
    getLogsMaxBlocks: null,
    cuPerSecond: null,
    monthlyCuCap: null,
    maxLogs: MAX_LOGS,
  },
};

export const UNPROVISIONED_SELF_HOSTED_NODE_CONTRACT: ProviderCapabilityContract = {
  provider: "self-hosted-node",
  chainId: DISCOVERY_INGEST_CHAIN_ID,
  receiptsPresent: false,
  emptyBlocks: false,
  archiveHeaders: "unavailable",
  proprietaryApis: {},
  capabilities: {
    historicalIngestion: cap(
      "unavailable",
      "eth_getLogs+eth_getBlockReceipts",
      "No self-hosted node URL is configured. Historical ingestion fails closed.",
    ),
    liveIngestion: cap(
      "unavailable",
      "eth_getBlockByNumber+eth_getBlockReceipts",
      "No self-hosted node URL is configured. Live ingestion fails closed.",
    ),
    contractIdentification: cap(
      "unavailable",
      "eth_getLogs+eth_getCode",
      "No self-hosted node URL is configured. Contract identification fails closed.",
    ),
    stateVerification: cap(
      "unavailable",
      "eth_call+eth_getBlockByNumber",
      "No self-hosted node URL is configured. State verification fails closed.",
    ),
    tokenMetadata: cap(
      "unavailable",
      "eth_call",
      "No self-hosted node URL is configured. Token metadata fails closed.",
    ),
  },
  limits: {
    getLogsMaxBlocks: ALCHEMY_FREE_GETLOGS_BLOCKS,
    cuPerSecond: ALCHEMY_FREE_CU_PER_SECOND,
    monthlyCuCap: null,
    maxLogs: MAX_LOGS,
  },
};

export const SELF_HOSTED_NODE_CONTRACT: ProviderCapabilityContract = {
  provider: "self-hosted-node",
  chainId: DISCOVERY_INGEST_CHAIN_ID,
  receiptsPresent: true,
  emptyBlocks: true,
  archiveHeaders: "unprobed",
  proprietaryApis: {},
  capabilities: {
    historicalIngestion: cap(
      "unprobed",
      "eth_getLogs+eth_getBlockReceipts",
      "Self-hosted node URL is configured. Archive depth, range, and receipts remain unprobed.",
    ),
    liveIngestion: cap(
      "unprobed",
      "eth_getBlockByNumber+eth_getBlockReceipts",
      "Self-hosted node URL is configured. Live capability remains unprobed until a bounded probe is approved.",
    ),
    contractIdentification: cap(
      "fallback",
      "eth_getLogs+eth_getCode",
      "Provider-neutral factory logs and bytecode reads, once the node URL is configured.",
    ),
    stateVerification: cap(
      "unprobed",
      "eth_call+eth_getBlockByNumber",
      "Requires an independently reachable node on chain 4663. Capability remains unprobed.",
    ),
    tokenMetadata: cap(
      "fallback",
      "eth_call",
      "ERC-20 eth_call against the configured node.",
    ),
  },
  limits: {
    getLogsMaxBlocks: ALCHEMY_FREE_GETLOGS_BLOCKS,
    cuPerSecond: ALCHEMY_FREE_CU_PER_SECOND,
    monthlyCuCap: null,
    maxLogs: MAX_LOGS,
  },
};

function unprobedRpcContract(
  provider: IngestProviderId,
  notes: { historical: string; live: string; archive: CapabilityAvailability; getLogsMaxBlocks: bigint | null; monthlyCuCap: number | null },
): ProviderCapabilityContract {
  return {
    provider,
    chainId: DISCOVERY_INGEST_CHAIN_ID,
    receiptsPresent: true,
    emptyBlocks: true,
    archiveHeaders: notes.archive,
    proprietaryApis: {},
    capabilities: {
      historicalIngestion: cap("unprobed", "eth_getLogs+eth_getBlockByNumber", notes.historical),
      liveIngestion: cap("unprobed", "eth_getLogs+eth_getBlockByNumber", notes.live),
      contractIdentification: cap(
        "unprobed",
        "eth_getLogs+eth_getCode",
        "Contract identification remains unprobed until a bounded capability probe is approved.",
      ),
      stateVerification: cap(
        "unprobed",
        "eth_call+eth_getBlockByNumber",
        "State verification remains unprobed until a bounded capability probe is approved.",
      ),
      tokenMetadata: cap(
        "unprobed",
        "eth_call",
        "Token metadata remains unprobed until a bounded capability probe is approved.",
      ),
    },
    limits: {
      getLogsMaxBlocks: notes.getLogsMaxBlocks,
      cuPerSecond: null,
      monthlyCuCap: notes.monthlyCuCap,
      maxLogs: MAX_LOGS,
    },
  };
}

export const DRPC_RPC_CONTRACT = unprobedRpcContract("drpc-rpc", {
  historical: "dRPC Free 50M CU/month is documented. Archive access, log range, and cutoff remain unverified.",
  live: "dRPC live polling remains unprobed. No live request is authorized.",
  archive: "unprobed",
  getLogsMaxBlocks: null,
  monthlyCuCap: 50_000_000,
});

export const VALIDATION_CLOUD_RPC_CONTRACT = unprobedRpcContract("validation-cloud-rpc", {
  historical: "Validation Cloud Free 50M CU and archive HTTPS/WSS are documented. Live range and cutoff remain unverified.",
  live: "Validation Cloud live polling remains unprobed. No live request is authorized.",
  archive: "unprobed",
  getLogsMaxBlocks: null,
  monthlyCuCap: 50_000_000,
});

export const CHAINSTACK_RPC_CONTRACT = unprobedRpcContract("chainstack-rpc", {
  historical: "Chainstack Developer documents 3M RU/month, 25 RPS, and a 100-block getLogs range. Those limits still require capability confirmation.",
  live: "Chainstack live polling remains unprobed. Extra usage is disabled. No live request is authorized.",
  archive: "unavailable",
  getLogsMaxBlocks: 100n,
  monthlyCuCap: null,
});

export const PINAX_RPC_CONTRACT = unprobedRpcContract("pinax-rpc", {
  historical: "Pinax RPC is listed. Free shared $25 allowance and 120 RPC calls/minute remain unprobed.",
  live: "Pinax live RPC remains unprobed. No live request is authorized.",
  archive: "unprobed",
  getLogsMaxBlocks: null,
  monthlyCuCap: null,
});

export const PINAX_SUBSTREAMS_CONTRACT: ProviderCapabilityContract = {
  provider: "pinax-substreams",
  chainId: DISCOVERY_INGEST_CHAIN_ID,
  receiptsPresent: false,
  emptyBlocks: true,
  archiveHeaders: "unprobed",
  proprietaryApis: {
    pinaxSubstreams: "unprobed",
    pinaxHostedSink: "unavailable",
    pinaxSepoliaSubstreams: "unavailable",
  },
  capabilities: {
    historicalIngestion: cap(
      "unprobed",
      "substreams-filtered-blocks",
      "Pinax Robinhood Mainnet Extended Substreams is listed. No stream is authorized. Completeness was not measured.",
    ),
    liveIngestion: cap(
      "unavailable",
      "substreams-filtered-blocks",
      "The Pinax stream remains unauthorized, so live ingestion is unavailable.",
    ),
    contractIdentification: cap(
      "fallback",
      "filtered-venue-logs+verification-rpc",
      "Pinax Substreams output is not contract proof. Venue creation logs plus verification RPC are required.",
    ),
    stateVerification: cap(
      "unavailable",
      "none",
      "Pinax Substreams does not serve getReserves or StateView. State verification stays on DISCOVERY_RPC_URL.",
    ),
    tokenMetadata: cap(
      "unavailable",
      "none",
      "Pinax Substreams does not serve ERC-20 metadata.",
    ),
  },
  limits: {
    getLogsMaxBlocks: null,
    cuPerSecond: null,
    monthlyCuCap: null,
    maxLogs: MAX_LOGS,
  },
};

export const PROVIDER_CAPABILITY_CONTRACTS: Record<IngestProviderId, ProviderCapabilityContract> = {
  "alchemy-rpc": ALCHEMY_RPC_CONTRACT,
  "quicknode-block-receipts": QUICKNODE_BLOCK_RECEIPTS_CONTRACT,
  "goldsky-raw-blocks-logs": GOLDSKY_RAW_BLOCKS_LOGS_CONTRACT,
  "graph-substreams": GRAPH_SUBSTREAMS_CONTRACT,
  "drpc-rpc": DRPC_RPC_CONTRACT,
  "validation-cloud-rpc": VALIDATION_CLOUD_RPC_CONTRACT,
  "chainstack-rpc": CHAINSTACK_RPC_CONTRACT,
  "pinax-rpc": PINAX_RPC_CONTRACT,
  "pinax-substreams": PINAX_SUBSTREAMS_CONTRACT,
  "self-hosted-node": SELF_HOSTED_NODE_CONTRACT,
};

export function capabilityContract(
  provider: IngestProviderId,
  options?: { selfHostedNodeConfigured?: boolean },
): ProviderCapabilityContract {
  if (provider === "self-hosted-node" && options?.selfHostedNodeConfigured !== true) {
    return UNPROVISIONED_SELF_HOSTED_NODE_CONTRACT;
  }
  return PROVIDER_CAPABILITY_CONTRACTS[provider];
}

export function declaredCapabilities(
  provider: IngestProviderId,
  options?: { selfHostedNodeConfigured?: boolean },
): DataCapability[] {
  const contract = capabilityContract(provider, options);
  return DATA_CAPABILITIES.filter((capability) => {
    const availability = contract.capabilities[capability].availability;
    return availability === "available" || availability === "fallback";
  });
}

/** Provider-neutral JSON-RPC methods used by dedicated verification RPC. */
export const PROVIDER_NEUTRAL_VERIFICATION_CAPABILITIES = ALCHEMY_RPC_CONTRACT.capabilities;
