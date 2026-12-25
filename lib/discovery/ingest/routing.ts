import { isAlchemyRpcUrl } from "../writer-rpc";
import { PROVIDER_NEUTRAL_VERIFICATION_CAPABILITIES, capabilityContract } from "./capabilities";
import {
  configuredVerificationRpcUrl,
  parseIngestProfile,
  parseIngestProviderId,
  resolveIngestRouting,
  selfHostedNodeConfigured,
  type DiscoveryIngestEnv,
} from "./config";
import type {
  CapabilityRouteResult,
  DataCapability,
  IngestProviderId,
  IngestRoutingTable,
} from "./types";
import { DATA_CAPABILITIES } from "./types";

function contractOptions(env: DiscoveryIngestEnv) {
  return { selfHostedNodeConfigured: selfHostedNodeConfigured(env) };
}

/** Stream and dataset providers are not verification RPC providers. */
function isVerificationRpcProvider(provider: IngestProviderId): boolean {
  return provider !== "goldsky-raw-blocks-logs" && provider !== "graph-substreams" && provider !== "pinax-substreams";
}

function verificationRpcFallbackProvider(
  env: DiscoveryIngestEnv,
  routing: IngestRoutingTable,
  url: string | null,
): IngestProviderId {
  if (url && isAlchemyRpcUrl(url)) return "alchemy-rpc";
  const rpcProvider = env.DISCOVERY_RPC_PROVIDER?.trim().toLowerCase();
  if (rpcProvider === "alchemy") return "alchemy-rpc";
  if (rpcProvider === "quicknode") return "quicknode-block-receipts";
  const profile = parseIngestProfile(env.DISCOVERY_INGEST_PROFILE);
  if (profile === "self-hosted") return "self-hosted-node";
  if (profile === "alchemy-only") return "alchemy-rpc";
  if (url && !isAlchemyRpcUrl(url)) {
    if (
      isVerificationRpcProvider(routing.liveIngestion) &&
      routing.liveIngestion !== "alchemy-rpc"
    ) {
      return routing.liveIngestion;
    }
    return "quicknode-block-receipts";
  }
  if (isVerificationRpcProvider(routing.stateVerification) && routing.stateVerification !== "alchemy-rpc") {
    return routing.stateVerification;
  }
  return "alchemy-rpc";
}

export function configuredVerificationProvider(
  env: DiscoveryIngestEnv,
  routing: IngestRoutingTable = resolveIngestRouting(env),
): IngestProviderId {
  const url = configuredVerificationRpcUrl(env);
  if (url && isAlchemyRpcUrl(url)) return "alchemy-rpc";

  const rpcProvider = env.DISCOVERY_RPC_PROVIDER?.trim().toLowerCase();
  if (rpcProvider === "alchemy") return "alchemy-rpc";
  if (rpcProvider === "quicknode") return "quicknode-block-receipts";

  const profile = parseIngestProfile(env.DISCOVERY_INGEST_PROFILE);
  if (profile === "self-hosted") return "self-hosted-node";

  const explicitState = parseIngestProviderId(env.DISCOVERY_INGEST_STATE_PROVIDER);
  if (explicitState && isVerificationRpcProvider(explicitState)) {
    if (explicitState !== "alchemy-rpc" || !url || isAlchemyRpcUrl(url) || profile === "alchemy-only") {
      return explicitState;
    }
  }

  if (profile === "alternative-provider") {
    if (routing.stateVerification === "self-hosted-node") return "self-hosted-node";
    if (routing.stateVerification !== "alchemy-rpc" && isVerificationRpcProvider(routing.stateVerification)) {
      return routing.stateVerification;
    }
    return "quicknode-block-receipts";
  }

  if (profile === "alchemy-only") return "alchemy-rpc";

  if (url && !isAlchemyRpcUrl(url) && (routing.stateVerification === "alchemy-rpc" || !isVerificationRpcProvider(routing.stateVerification))) {
    if (
      isVerificationRpcProvider(routing.liveIngestion) &&
      routing.liveIngestion !== "alchemy-rpc"
    ) {
      return routing.liveIngestion;
    }
    return "quicknode-block-receipts";
  }

  if (!isVerificationRpcProvider(routing.stateVerification)) {
    return verificationRpcFallbackProvider(env, routing, url);
  }

  return routing.stateVerification;
}

export function resolveCapabilityRoute(
  capability: DataCapability,
  env: DiscoveryIngestEnv = process.env,
  routing: IngestRoutingTable = resolveIngestRouting(env),
): CapabilityRouteResult {
  const preferred = routing[capability];
  if (preferred === "self-hosted-node" && !selfHostedNodeConfigured(env)) {
    return {
      status: "unavailable",
      capability,
      reason: "self-hosted-node is unprovisioned. Fail closed until DISCOVERY_SELF_HOSTED_NODE_URL is configured.",
    };
  }
  const contract = capabilityContract(preferred, contractOptions(env));
  const declared = contract.capabilities[capability];

  if (declared.availability === "available") {
    return { status: "available", provider: preferred, method: declared.method };
  }

  if (declared.availability === "fallback") {
    return {
      status: "fallback",
      provider: preferred,
      method: declared.method,
      reason: declared.notes,
    };
  }

  if (declared.availability === "unprobed") {
    return {
      status: "unavailable",
      capability,
      reason: `${preferred} ${capability} is unprobed. Fail closed until a bounded capability probe is approved.`,
    };
  }

  const verificationFallbackCapabilities: DataCapability[] = [
    "contractIdentification",
    "stateVerification",
    "tokenMetadata",
  ];
  const fallbackProvider = configuredVerificationProvider(env, routing);
  const fallbackDeclared = PROVIDER_NEUTRAL_VERIFICATION_CAPABILITIES[capability];
  const verificationConfigured = Boolean(configuredVerificationRpcUrl(env));
  const selfHostedBlocked = fallbackProvider === "self-hosted-node" && !selfHostedNodeConfigured(env);
  if (
    verificationFallbackCapabilities.includes(capability) &&
    verificationConfigured &&
    !selfHostedBlocked &&
    (fallbackDeclared.availability === "available" || fallbackDeclared.availability === "fallback")
  ) {
    return {
      status: "fallback",
      provider: fallbackProvider,
      method: fallbackDeclared.method,
      reason: `${preferred} does not serve ${capability}. Provider-neutral fallback uses dedicated verification RPC.`,
    };
  }

  return {
    status: "unavailable",
    capability,
    reason: `${preferred} cannot serve ${capability}, and no provider-neutral fallback is configured.`,
  };
}

export function resolveAllCapabilityRoutes(
  env: DiscoveryIngestEnv = process.env,
): Record<DataCapability, CapabilityRouteResult> {
  const routing = resolveIngestRouting(env);
  const resolved = {} as Record<DataCapability, CapabilityRouteResult>;
  for (const capability of DATA_CAPABILITIES) {
    resolved[capability] = resolveCapabilityRoute(capability, env, routing);
  }
  return resolved;
}

export function requireAvailableRoute(
  capability: DataCapability,
  env: DiscoveryIngestEnv = process.env,
): CapabilityRouteResult {
  const route = resolveCapabilityRoute(capability, env);
  if (route.status === "unavailable") {
    throw new Error(route.reason);
  }
  return route;
}
