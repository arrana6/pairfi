/**
 * Credential-safe capability-probe runner.
 *
 * Default mode is dry-run. Live mode is refused. The runner never opens a
 * socket, never reads a credential file, and never prints an endpoint URL.
 */
import {
  capabilityProbePlan,
  dryRunCapabilityProbe,
  refuseLiveCapabilityProbe,
  type CapabilityProbeProvider,
} from "../../lib/discovery/ingest/capability-probe";
import { DiscoveryIngestError } from "../../lib/discovery/ingest/types";

const PROVIDERS: CapabilityProbeProvider[] = [
  "drpc-rpc",
  "validation-cloud-rpc",
  "quicknode-block-receipts",
  "goldsky-raw-blocks-logs",
];

function parseProvider(raw: string | undefined): CapabilityProbeProvider {
  const value = raw?.trim();
  if (value && (PROVIDERS as string[]).includes(value)) return value as CapabilityProbeProvider;
  throw new DiscoveryIngestError("unknown-provider", "Capability probe requires one of the four remaining providers.");
}

function main(): void {
  const provider = parseProvider(process.argv[2] ?? process.env.DISCOVERY_CAPABILITY_PROBE_PROVIDER);
  const liveRequested =
    process.argv.includes("--live") || process.env.DISCOVERY_CAPABILITY_PROBE_LIVE?.trim().toLowerCase() === "true";
  const plan = dryRunCapabilityProbe(provider);
  console.log(
    JSON.stringify(
      {
        mode: liveRequested ? "live-refused" : "dry-run",
        provider: plan.provider,
        chainId: plan.chainId,
        maxHttpsRequests: plan.maxHttpsRequests,
        maxWssSubscriptions: plan.maxWssSubscriptions,
        maxWssNotifications: plan.maxWssNotifications,
        maxCuOrCredits: plan.maxCuOrCredits,
        maxWallClockMs: plan.maxWallClockMs,
        maxConcurrency: plan.maxConcurrency,
        maxRetries: plan.maxRetries,
        liveExecution: plan.liveExecution,
        refusalReasons: plan.refusalReasons,
      },
      null,
      2,
    ),
  );
  if (liveRequested) {
    refuseLiveCapabilityProbe(provider);
  }
  capabilityProbePlan(provider);
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : "Capability probe failed closed.";
  console.error(message);
  process.exit(1);
}
