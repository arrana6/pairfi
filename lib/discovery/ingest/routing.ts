import { capabilityContract } from "./capabilities";
import { resolveIngestRouting, type DiscoveryIngestEnv } from "./config";
import type {
  CapabilityRouteResult,
  DataCapability,
  IngestProviderId,
  IngestRoutingTable,
} from "./types";
import { DATA_CAPABILITIES } from "./types";

const VERIFICATION_RPC: IngestProviderId = "alchemy-rpc";

function verificationProvider(env: DiscoveryIngestEnv, routing: IngestRoutingTable): IngestProviderId {
  if (env.DISCOVERY_VERIFY_RPC_URL?.trim() || env.DISCOVERY_RPC_URL?.trim()) {
    const profile = env.DISCOVERY_INGEST_PROFILE?.trim();
    if (profile === "self-hosted") return "self-hosted-node";
    if (profile === "alternative-provider" && !env.DISCOVERY_RPC_URL?.includes("alchemy.com")) {
      return routing.stateVerification === "self-hosted-node" ? "self-hosted-node" : VERIFICATION_RPC;
    }
  }
  return VERIFICATION_RPC;
}

export function resolveCapabilityRoute(
  capability: DataCapability,
  env: DiscoveryIngestEnv = process.env,
  routing: IngestRoutingTable = resolveIngestRouting(env),
): CapabilityRouteResult {
  const preferred = routing[capability];
  const contract = capabilityContract(preferred);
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

  const fallbackProvider = verificationProvider(env, routing);
  const fallbackContract = capabilityContract(fallbackProvider);
  const fallbackDeclared = fallbackContract.capabilities[capability];
  const verificationConfigured = Boolean(env.DISCOVERY_VERIFY_RPC_URL?.trim() || env.DISCOVERY_RPC_URL?.trim());
  if (
    verificationConfigured &&
    preferred !== fallbackProvider &&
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
