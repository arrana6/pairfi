/**
 * Capability-based Discovery ingest configuration.
 *
 * Missing settings fail closed to today's writer safety defaults.
 * Trading RPC names are never inherited. Secrets are never printed.
 */
import { isPublicRobinhoodRpc } from "../venues";
import {
  ALCHEMY_FREE_CU_PER_SECOND,
  ALCHEMY_FREE_GETLOGS_BLOCKS,
  DiscoveryWriterRpcConfigError,
  isAlchemyRpcUrl,
  requireDiscoveryWriterRpcUrl,
} from "../writer-rpc";
import { capabilityContract } from "./capabilities";
import {
  DATA_CAPABILITIES,
  DiscoveryIngestError,
  INGEST_PROFILES,
  INGEST_PROVIDER_IDS,
  type DataCapability,
  type IngestProfile,
  type IngestProviderId,
  type IngestRoutingTable,
} from "./types";

export type DiscoveryIngestEnv = Record<string, string | undefined>;

const TRADING_RPC_NAMES = [
  "ROBINHOOD_MAINNET_RPC_URL",
  "ROBINHOOD_MAINNET_RPC_FALLBACK_URL",
  "PAIRFI_LIVE_RPC_URL",
] as const;

const ROUTE_ENV: Record<DataCapability, string> = {
  historicalIngestion: "DISCOVERY_INGEST_HISTORICAL_PROVIDER",
  liveIngestion: "DISCOVERY_INGEST_LIVE_PROVIDER",
  contractIdentification: "DISCOVERY_INGEST_CONTRACT_PROVIDER",
  stateVerification: "DISCOVERY_INGEST_STATE_PROVIDER",
  tokenMetadata: "DISCOVERY_INGEST_METADATA_PROVIDER",
};

export function parseIngestProviderId(raw: string | undefined): IngestProviderId | null {
  const value = raw?.trim();
  if (!value) return null;
  if ((INGEST_PROVIDER_IDS as readonly string[]).includes(value)) return value as IngestProviderId;
  throw new DiscoveryIngestError("unknown-provider", `Unknown Discovery ingest provider '${value}'.`);
}

export function parseIngestProfile(raw: string | undefined): IngestProfile {
  const value = raw?.trim();
  if (!value) return "alchemy-only";
  if ((INGEST_PROFILES as readonly string[]).includes(value)) return value as IngestProfile;
  throw new DiscoveryIngestError("unknown-profile", `Unknown Discovery ingest profile '${value}'.`);
}

function defaultProviderForProfile(profile: IngestProfile, capability: DataCapability): IngestProviderId {
  if (profile === "alchemy-only") return "alchemy-rpc";
  if (profile === "self-hosted") return "self-hosted-node";
  if (profile === "alternative-provider") {
    if (capability === "stateVerification" || capability === "tokenMetadata" || capability === "contractIdentification") {
      return "quicknode-block-receipts";
    }
    return "quicknode-block-receipts";
  }
  if (capability === "liveIngestion") return "quicknode-block-receipts";
  return "alchemy-rpc";
}

export function resolveIngestRouting(env: DiscoveryIngestEnv = process.env): IngestRoutingTable {
  const profile = parseIngestProfile(env.DISCOVERY_INGEST_PROFILE);
  const routing = {} as IngestRoutingTable;
  for (const capability of DATA_CAPABILITIES) {
    routing[capability] = parseIngestProviderId(env[ROUTE_ENV[capability]]) ?? defaultProviderForProfile(profile, capability);
  }
  if (profile === "alchemy-only") {
    for (const capability of DATA_CAPABILITIES) {
      if (routing[capability] !== "alchemy-rpc") {
        throw new DiscoveryIngestError(
          "profile-mismatch",
          "alchemy-only profile refuses a non-Alchemy ingest provider.",
        );
      }
    }
  }
  if (profile === "self-hosted") {
    for (const capability of DATA_CAPABILITIES) {
      const explicit = parseIngestProviderId(env[ROUTE_ENV[capability]]);
      if (!explicit && routing[capability] !== "self-hosted-node") {
        throw new DiscoveryIngestError(
          "profile-mismatch",
          "self-hosted profile keeps ingest on the self-hosted node stub unless a route is explicit.",
        );
      }
    }
  }
  return routing;
}

export function configuredGetLogsMaxBlocks(env: DiscoveryIngestEnv = process.env): bigint {
  const explicit = env.DISCOVERY_GETLOGS_MAX_BLOCKS?.trim() || env.DISCOVERY_RPC_GETLOGS_MAX_BLOCKS?.trim();
  if (explicit) {
    if (!/^[1-9][0-9]*$/.test(explicit)) {
      throw new DiscoveryWriterRpcConfigError("DISCOVERY_GETLOGS_MAX_BLOCKS must be a positive base-10 integer.");
    }
    return BigInt(explicit);
  }
  return ALCHEMY_FREE_GETLOGS_BLOCKS;
}

export function configuredCuPerSecond(env: DiscoveryIngestEnv = process.env): number {
  const explicit = env.DISCOVERY_RPC_CU_PER_SECOND?.trim();
  if (explicit) {
    if (!/^[1-9][0-9]*$/.test(explicit)) {
      throw new DiscoveryIngestError("malformed-capability", "DISCOVERY_RPC_CU_PER_SECOND must be a positive base-10 integer.");
    }
    return Number(explicit);
  }
  return ALCHEMY_FREE_CU_PER_SECOND;
}

export function configuredMonthlyCuCap(env: DiscoveryIngestEnv = process.env): number | null {
  const explicit = env.DISCOVERY_RPC_MONTHLY_CU_CAP?.trim();
  if (!explicit) return null;
  if (!/^[1-9][0-9]*$/.test(explicit)) {
    throw new DiscoveryIngestError("malformed-capability", "DISCOVERY_RPC_MONTHLY_CU_CAP must be a positive base-10 integer.");
  }
  return Number(explicit);
}

export function configuredMaxLogs(env: DiscoveryIngestEnv = process.env): number {
  const explicit = env.DISCOVERY_RPC_MAX_LOGS?.trim();
  if (!explicit) return 10_000;
  if (!/^[1-9][0-9]*$/.test(explicit)) {
    throw new DiscoveryIngestError("malformed-capability", "DISCOVERY_RPC_MAX_LOGS must be a positive base-10 integer.");
  }
  return Number(explicit);
}

function httpsDedicatedUrl(raw: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new DiscoveryIngestError("invalid-rpc", `${label} is invalid.`);
  }
  if (parsed.protocol !== "https:") {
    throw new DiscoveryIngestError("invalid-rpc", `${label} must be an https URL.`);
  }
  if (isPublicRobinhoodRpc(raw)) {
    throw new DiscoveryIngestError("public-rpc", `${label} points at the public Robinhood RPC.`);
  }
  return raw;
}

export function requireDiscoveryVerifyRpcUrl(env: DiscoveryIngestEnv = process.env): string {
  const dedicated = env.DISCOVERY_VERIFY_RPC_URL?.trim();
  if (dedicated) return httpsDedicatedUrl(dedicated, "DISCOVERY_VERIFY_RPC_URL");
  return requireDiscoveryWriterRpcUrl(env);
}

export function configuredSelfHostedNodeUrl(env: DiscoveryIngestEnv = process.env): string | null {
  const raw = env.DISCOVERY_SELF_HOSTED_NODE_URL?.trim();
  if (!raw) return null;
  return httpsDedicatedUrl(raw, "DISCOVERY_SELF_HOSTED_NODE_URL");
}

export function selfHostedNodeConfigured(env: DiscoveryIngestEnv = process.env): boolean {
  return configuredSelfHostedNodeUrl(env) != null;
}

export function configuredVerificationRpcUrl(env: DiscoveryIngestEnv = process.env): string | null {
  const dedicated = env.DISCOVERY_VERIFY_RPC_URL?.trim() || env.DISCOVERY_RPC_URL?.trim();
  return dedicated || null;
}

export function assertTradingRpcIsolation(env: DiscoveryIngestEnv = process.env): void {
  const discovery = env.DISCOVERY_RPC_URL?.trim() ?? "";
  if (!discovery) {
    throw new DiscoveryIngestError(
      "missing-discovery-rpc",
      "DISCOVERY_RPC_URL is required. Discovery ingest does not inherit trading RPC names.",
    );
  }
  httpsDedicatedUrl(discovery, "DISCOVERY_RPC_URL");
  for (const name of TRADING_RPC_NAMES) {
    const trading = env[name]?.trim();
    if (trading && trading === discovery) {
      throw new DiscoveryIngestError(
        "trading-rpc-shared",
        "Discovery ingest RPC must stay isolated from trading RPC.",
      );
    }
  }
  const verify = env.DISCOVERY_VERIFY_RPC_URL?.trim();
  if (verify) {
    httpsDedicatedUrl(verify, "DISCOVERY_VERIFY_RPC_URL");
    for (const name of TRADING_RPC_NAMES) {
      const trading = env[name]?.trim();
      if (trading && trading === verify) {
        throw new DiscoveryIngestError(
          "trading-rpc-shared",
          "Discovery verification RPC must stay isolated from trading RPC.",
        );
      }
    }
  }
}

export function ingestCapabilitySnapshot(env: DiscoveryIngestEnv = process.env) {
  const missingRange = !env.DISCOVERY_GETLOGS_MAX_BLOCKS?.trim() && !env.DISCOVERY_RPC_GETLOGS_MAX_BLOCKS?.trim();
  const missingCu = !env.DISCOVERY_RPC_CU_PER_SECOND?.trim();
  return {
    profile: parseIngestProfile(env.DISCOVERY_INGEST_PROFILE),
    routing: resolveIngestRouting(env),
    getLogsMaxBlocks: missingRange ? ALCHEMY_FREE_GETLOGS_BLOCKS : configuredGetLogsMaxBlocks(env),
    cuPerSecond: missingCu ? ALCHEMY_FREE_CU_PER_SECOND : configuredCuPerSecond(env),
    monthlyCuCap: configuredMonthlyCuCap(env),
    maxLogs: configuredMaxLogs(env),
    hostnameAssumedAlchemy: env.DISCOVERY_RPC_URL ? isAlchemyRpcUrl(env.DISCOVERY_RPC_URL) : false,
    contracts: INGEST_PROVIDER_IDS.map((provider) => capabilityContract(provider).provider),
  };
}

export function writerSafeDefaultsUnchanged(env: DiscoveryIngestEnv = process.env): boolean {
  return (
    !env.DISCOVERY_GETLOGS_MAX_BLOCKS?.trim() &&
    !env.DISCOVERY_RPC_CU_PER_SECOND?.trim() &&
    configuredGetLogsMaxBlocks({}) === ALCHEMY_FREE_GETLOGS_BLOCKS &&
    configuredCuPerSecond({}) === ALCHEMY_FREE_CU_PER_SECOND
  );
}
