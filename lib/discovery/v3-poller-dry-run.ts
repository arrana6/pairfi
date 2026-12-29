/**
 * Read-only Uniswap V3 poller dry run.
 * Writes nothing, opens no database, and does not start the live poller.
 * V3 has no proven start block, so the caller must pass an explicit range.
 */
import type { PublicClient } from "viem";
import { MemoryDiscoveryStore } from "./engine";
import { fetchV3RangeLogs } from "./live";
import { discoveryVenueRegistry, livePollerEnabled } from "./venue-registry";
import { LIVE_PRODUCTION_ACTIVATION_APPROVED } from "./writer-controls";
import { WRITER_FENCING_MIGRATION_APPLIED } from "./writer-fence";

export const V3_DRY_RUN_MAX_SPAN = 8n;
export const V3_DRY_RUN_REQUEST_CAP = 24;

export type V3DryRunReport = {
  from: bigint;
  to: bigint;
  blocks: bigint;
  requests: number;
  logs: number;
  elapsedMs: number;
  blocksPerSec: number;
  startBlock: null;
  livePoller: false;
  wrote: false;
};

export class V3DryRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "V3DryRunError";
  }
}

export function parseV3DryRunRange(argv: readonly string[]): { from: bigint; to: bigint } {
  const fromRaw = flag(argv, "--from");
  const toRaw = flag(argv, "--to");
  if (fromRaw == null || toRaw == null) {
    throw new V3DryRunError("V3 poller dry run requires --from and --to. V3 startBlock is null.");
  }
  if (!/^(0|[1-9][0-9]*)$/.test(fromRaw) || !/^(0|[1-9][0-9]*)$/.test(toRaw)) {
    throw new V3DryRunError("V3 poller dry run range must be non-negative base-10 integers.");
  }
  const from = BigInt(fromRaw);
  const to = BigInt(toRaw);
  if (to < from) throw new V3DryRunError("V3 poller dry run refuses an inverted range.");
  const span = to - from + 1n;
  if (span > V3_DRY_RUN_MAX_SPAN) {
    throw new V3DryRunError(`V3 poller dry run refuses a span above ${V3_DRY_RUN_MAX_SPAN.toString()} blocks.`);
  }
  return { from, to };
}

function flag(argv: readonly string[], name: string): string | null {
  const index = argv.indexOf(name);
  if (index < 0) return null;
  return argv[index + 1] ?? null;
}

export function resolveV3DryRunRequestCap(requested?: number): number {
  if (requested == null) return V3_DRY_RUN_REQUEST_CAP;
  if (!Number.isFinite(requested) || requested < 1) {
    throw new V3DryRunError(`V3 poller dry run request cap must be a positive integer no larger than ${V3_DRY_RUN_REQUEST_CAP}.`);
  }
  return Math.min(Math.floor(requested), V3_DRY_RUN_REQUEST_CAP);
}

export function capDiscoveryClient(client: PublicClient, cap: number): { client: PublicClient; requests: () => number } {
  const effectiveCap = resolveV3DryRunRequestCap(cap);
  let used = 0;
  const count = () => {
    used += 1;
    if (used > effectiveCap) throw new V3DryRunError(`V3 poller dry run exceeded the hard request cap of ${effectiveCap}.`);
  };
  const wrapped = new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function") return value;
      if (prop === "getLogs" || prop === "getBlock" || prop === "getBlockNumber" || prop === "getChainId" || prop === "getBlockReceipts") {
        return (...args: unknown[]) => {
          count();
          return value.apply(target, args);
        };
      }
      return value.bind(target);
    },
  });
  return { client: wrapped, requests: () => used };
}

export async function runV3PollerDryRun(input: {
  client: PublicClient;
  from: bigint;
  to: bigint;
  requestCap?: number;
  now?: () => number;
}): Promise<V3DryRunReport> {
  if (LIVE_PRODUCTION_ACTIVATION_APPROVED || WRITER_FENCING_MIGRATION_APPLIED) {
    throw new V3DryRunError("V3 poller dry run refuses activated writer flags.");
  }
  const v3 = discoveryVenueRegistry().find((entry) => entry.venueId === "uniswap-v3");
  if (!v3 || v3.startBlock != null || livePollerEnabled(v3)) {
    throw new V3DryRunError("V3 poller dry run requires startBlock null and livePoller off.");
  }
  const span = input.to - input.from + 1n;
  if (input.to < input.from || span > V3_DRY_RUN_MAX_SPAN) {
    throw new V3DryRunError(`V3 poller dry run refuses a span above ${V3_DRY_RUN_MAX_SPAN.toString()} blocks.`);
  }
  const cap = resolveV3DryRunRequestCap(input.requestCap);
  const capped = capDiscoveryClient(input.client, cap);
  const now = input.now ?? Date.now;
  const started = now();
  const chainId = await capped.client.getChainId();
  if (chainId !== 4663) throw new V3DryRunError(`V3 poller dry run refuses chain ${chainId}.`);
  const store = new MemoryDiscoveryStore();
  const fetched = await fetchV3RangeLogs(capped.client, store, input.from, input.to, false);
  const elapsedMs = Math.max(1, now() - started);
  const blocks = span;
  const logs = fetched.logs.length + (fetched.pairLogs?.length ?? 0);
  return {
    from: input.from,
    to: input.to,
    blocks,
    requests: capped.requests(),
    logs,
    elapsedMs,
    blocksPerSec: Number(blocks) / (elapsedMs / 1000),
    startBlock: null,
    livePoller: false,
    wrote: false,
  };
}
