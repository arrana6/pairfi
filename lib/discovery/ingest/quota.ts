/**
 * Multi-unit Discovery quota ledger.
 *
 * Thresholds are proposed evaluation defaults, not approved production settings.
 * Missing hard limits keep the provider disabled. Local accounting is
 * authoritative for cutoff. Provider-side reports may only increase used.
 * Discovery and trading budgets stay isolated.
 */
import { DiscoveryIngestError, type IngestProviderId } from "./types";

export const QUOTA_UNITS = [
  "compute-units",
  "api-requests",
  "request-units",
  "processed-blocks",
  "egress-bytes",
  "credits",
  "usd-micro",
] as const;
export type QuotaUnit = (typeof QUOTA_UNITS)[number];

export const RUNTIME_PRIORITIES = ["P0", "P1", "P2", "P3", "P4"] as const;
export type RuntimePriority = (typeof RUNTIME_PRIORITIES)[number];

export const QUOTA_DOMAINS = ["discovery", "trading"] as const;
export type QuotaDomain = (typeof QUOTA_DOMAINS)[number];

/** Proposed defaults for evaluation. Not approved production settings. */
export const PROPOSED_QUOTA_THRESHOLDS = {
  reduceLowPriority: 0.7,
  reserveEssential: 0.85,
  stopNonessential: 0.95,
  hardCutoff: 1,
} as const;

export type QuotaBand =
  | "normal"
  | "reduce-low-priority"
  | "reserve-essential"
  | "stop-nonessential"
  | "hard-cutoff"
  | "unestablished";

export type ProviderQuotaPolicy = {
  provider: IngestProviderId | "uniswap-api";
  unit: QuotaUnit;
  hardLimit: number | null;
  monthlyReset: boolean;
  creditExpiresAt: string | null;
  maxConcurrentWorkers: number | null;
  maxConcurrentStreams: number | null;
  uncertaintyBps: number;
};

export type QuotaReservation = {
  id: string;
  amount: number;
  priority: RuntimePriority;
  workers: number;
  streams: number;
};

function periodKey(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function conservativeAmount(amount: number, uncertaintyBps: number): number {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new DiscoveryIngestError("malformed-quota", "Quota charge must be a non-negative finite number.");
  }
  return Math.ceil(amount * (1 + uncertaintyBps / 10_000));
}

export function quotaBand(usedRatio: number | null): QuotaBand {
  if (usedRatio == null) return "unestablished";
  if (!Number.isFinite(usedRatio) || usedRatio >= PROPOSED_QUOTA_THRESHOLDS.hardCutoff) return "hard-cutoff";
  if (usedRatio >= PROPOSED_QUOTA_THRESHOLDS.stopNonessential) return "stop-nonessential";
  if (usedRatio >= PROPOSED_QUOTA_THRESHOLDS.reserveEssential) return "reserve-essential";
  if (usedRatio >= PROPOSED_QUOTA_THRESHOLDS.reduceLowPriority) return "reduce-low-priority";
  return "normal";
}

export function priorityAllowed(priority: RuntimePriority, band: QuotaBand): boolean {
  if (band === "unestablished" || band === "hard-cutoff") return false;
  if (band === "stop-nonessential") return priority === "P0";
  if (band === "reserve-essential") return priority === "P0" || priority === "P1";
  if (band === "reduce-low-priority") return priority !== "P4";
  return true;
}

const PINAX_SHARED_LEDGER = Symbol("pinax-shared-ledger");

export class ProviderQuotaLedger {
  used = 0;
  reserved = 0;
  exhausted = false;
  private period: string;
  private workers = 0;
  private streams = 0;
  private readonly reservations = new Map<string, QuotaReservation>();
  private nextReservation = 1;

  constructor(
    readonly domain: QuotaDomain,
    readonly policy: ProviderQuotaPolicy,
    now: Date = new Date(),
    pinaxSharedToken?: typeof PINAX_SHARED_LEDGER,
  ) {
    if ((policy.provider === "pinax-rpc" || policy.provider === "pinax-substreams") && pinaxSharedToken !== PINAX_SHARED_LEDGER) {
      throw new DiscoveryIngestError(
        "shared-allowance-required",
        "Pinax Free uses one shared $25 allowance. Use sharedPinaxQuotaLedger().",
      );
    }
    this.period = periodKey(now);
  }

  snapshot(now: Date = new Date()) {
    this.rollPeriod(now);
    const committed = this.used + this.reserved;
    const ratio =
      this.policy.hardLimit == null ? null : this.policy.hardLimit === 0 ? Number.POSITIVE_INFINITY : committed / this.policy.hardLimit;
    return {
      domain: this.domain,
      provider: this.policy.provider,
      unit: this.policy.unit,
      hardLimit: this.policy.hardLimit,
      used: this.used,
      reserved: this.reserved,
      remaining: this.policy.hardLimit == null ? null : Math.max(0, this.policy.hardLimit - committed),
      band: this.expired(now) || this.policy.hardLimit === 0 ? ("hard-cutoff" as const) : quotaBand(ratio),
      period: this.period,
      workers: this.workers,
      streams: this.streams,
      creditExpiresAt: this.policy.creditExpiresAt,
    };
  }

  assertEnabled(now: Date = new Date()): void {
    this.rollPeriod(now);
    if (this.policy.hardLimit == null) {
      throw new DiscoveryIngestError(
        "hard-limit-unestablished",
        `${this.policy.provider} has no established hard spending limit. The provider stays disabled.`,
      );
    }
    if (this.policy.hardLimit === 0) {
      this.exhausted = true;
      throw new DiscoveryIngestError(
        "budget-exhausted",
        `${this.policy.provider} quota is at the hard local cutoff. Checkpoint was not moved.`,
      );
    }
    if (this.expired(now)) {
      this.exhausted = true;
      throw new DiscoveryIngestError(
        "credit-expired",
        `${this.policy.provider} temporary credits have expired. Checkpoint was not moved.`,
      );
    }
  }

  reserve(input: {
    amount: number;
    priority: RuntimePriority;
    domain: QuotaDomain;
    now?: Date;
    workers?: number;
    streams?: number;
  }): QuotaReservation {
    const now = input.now ?? new Date();
    this.assertDomain(input.domain);
    this.assertEnabled(now);
    const amount = conservativeAmount(input.amount, this.policy.uncertaintyBps);
    const nextWorkers = this.workers + (input.workers ?? 1);
    const nextStreams = this.streams + (input.streams ?? 0);
    if (this.policy.maxConcurrentWorkers != null && nextWorkers > this.policy.maxConcurrentWorkers) {
      throw new DiscoveryIngestError("concurrency-limit", `${this.policy.provider} concurrent worker limit would be exceeded.`);
    }
    if (this.policy.maxConcurrentStreams != null && nextStreams > this.policy.maxConcurrentStreams) {
      throw new DiscoveryIngestError("concurrency-limit", `${this.policy.provider} concurrent stream limit would be exceeded.`);
    }
    const current = this.used + this.reserved;
    if (current >= this.policy.hardLimit!) {
      this.exhausted = true;
      throw new DiscoveryIngestError(
        "budget-exhausted",
        `${this.policy.provider} quota is at the hard local cutoff. Checkpoint was not moved.`,
      );
    }
    const projected = current + amount;
    if (projected > this.policy.hardLimit!) {
      this.exhausted = true;
      throw new DiscoveryIngestError(
        "budget-exhausted",
        `${this.policy.provider} quota would exceed the hard local cutoff. Checkpoint was not moved.`,
      );
    }
    const band = quotaBand(projected / this.policy.hardLimit!);
    const allowedBand = projected === this.policy.hardLimit! ? "stop-nonessential" : band;
    if (!priorityAllowed(input.priority, allowedBand === "hard-cutoff" ? "stop-nonessential" : allowedBand)) {
      throw new DiscoveryIngestError(
        "priority-throttled",
        `${this.policy.provider} ${input.priority} work is refused at the ${band} quota band. Checkpoint was not moved.`,
      );
    }
    const reservation: QuotaReservation = {
      id: `${this.policy.provider}:${this.nextReservation++}`,
      amount,
      priority: input.priority,
      workers: input.workers ?? 1,
      streams: input.streams ?? 0,
    };
    this.reservations.set(reservation.id, reservation);
    this.reserved += amount;
    this.workers = nextWorkers;
    this.streams = nextStreams;
    return reservation;
  }

  commit(reservationId: string, actualAmount?: number): void {
    const reservation = this.requireReservation(reservationId);
    const charged = actualAmount == null ? reservation.amount : conservativeAmount(actualAmount, this.policy.uncertaintyBps);
    const outstanding = this.reserved - reservation.amount;
    const projectedUsed = this.used + charged;
    if (this.policy.hardLimit != null && projectedUsed + outstanding > this.policy.hardLimit) {
      this.exhausted = projectedUsed > this.policy.hardLimit;
      throw new DiscoveryIngestError(
        "budget-exhausted",
        `${this.policy.provider} actual charge would exceed the hard local cutoff. Checkpoint was not moved.`,
      );
    }
    this.reserved -= reservation.amount;
    this.used = projectedUsed;
    this.workers = Math.max(0, this.workers - reservation.workers);
    this.streams = Math.max(0, this.streams - reservation.streams);
    this.reservations.delete(reservationId);
    if (this.policy.hardLimit != null && this.used >= this.policy.hardLimit) this.exhausted = true;
  }

  release(reservationId: string): void {
    const reservation = this.reservations.get(reservationId);
    if (!reservation) return;
    this.reserved -= reservation.amount;
    this.workers = Math.max(0, this.workers - reservation.workers);
    this.streams = Math.max(0, this.streams - reservation.streams);
    this.reservations.delete(reservationId);
  }

  applyProviderReport(reportedUsed: number, now: Date = new Date()): void {
    this.rollPeriod(now);
    if (!Number.isFinite(reportedUsed) || reportedUsed < 0) {
      throw new DiscoveryIngestError("malformed-quota", "Provider usage report is malformed.");
    }
    if (reportedUsed > this.used) this.used = reportedUsed;
    if (this.policy.hardLimit != null && this.used + this.reserved >= this.policy.hardLimit) {
      this.exhausted = true;
    }
  }

  recoverAfterRestart(input: { used: number; period: string; now?: Date }): void {
    const now = input.now ?? new Date();
    this.period = input.period;
    this.used = input.used;
    this.reserved = 0;
    this.workers = 0;
    this.streams = 0;
    this.reservations.clear();
    this.rollPeriod(now);
    this.exhausted = this.policy.hardLimit != null && this.used >= this.policy.hardLimit;
  }

  private expired(now: Date): boolean {
    if (!this.policy.creditExpiresAt) return false;
    const expiresAt = Date.parse(this.policy.creditExpiresAt);
    if (!Number.isFinite(expiresAt)) {
      throw new DiscoveryIngestError("malformed-quota", `${this.policy.provider} credit expiry is malformed.`);
    }
    return now.getTime() >= expiresAt;
  }

  private rollPeriod(now: Date): void {
    if (!this.policy.monthlyReset) return;
    const next = periodKey(now);
    if (next === this.period) return;
    this.period = next;
    this.used = 0;
    this.reserved = 0;
    this.workers = 0;
    this.streams = 0;
    this.reservations.clear();
    this.exhausted = false;
  }

  private assertDomain(domain: QuotaDomain): void {
    if (domain !== this.domain) {
      throw new DiscoveryIngestError(
        "budget-domain-mismatch",
        `${this.domain} quota cannot be charged by ${domain} work.`,
      );
    }
  }

  private requireReservation(id: string): QuotaReservation {
    const reservation = this.reservations.get(id);
    if (!reservation) {
      throw new DiscoveryIngestError("unknown-reservation", "Quota reservation is missing. Checkpoint was not moved.");
    }
    return reservation;
  }
}

export function documentedFreeQuotaPolicies(): ProviderQuotaPolicy[] {
  return [
    {
      provider: "alchemy-rpc",
      unit: "compute-units",
      hardLimit: 30_000_000,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: null,
      maxConcurrentStreams: null,
      uncertaintyBps: 0,
    },
    {
      provider: "graph-substreams",
      unit: "processed-blocks",
      hardLimit: 7_000_000,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: 5,
      maxConcurrentStreams: 2,
      uncertaintyBps: 0,
    },
    {
      provider: "graph-substreams",
      unit: "egress-bytes",
      hardLimit: 5 * 1024 * 1024 * 1024,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: 5,
      maxConcurrentStreams: 2,
      uncertaintyBps: 0,
    },
    {
      provider: "quicknode-block-receipts",
      unit: "credits",
      hardLimit: null,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: null,
      maxConcurrentStreams: null,
      uncertaintyBps: 1000,
    },
    {
      provider: "goldsky-raw-blocks-logs",
      unit: "credits",
      hardLimit: null,
      monthlyReset: false,
      creditExpiresAt: null,
      maxConcurrentWorkers: null,
      maxConcurrentStreams: null,
      uncertaintyBps: 1000,
    },
    {
      provider: "uniswap-api",
      unit: "api-requests",
      hardLimit: null,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: null,
      maxConcurrentStreams: null,
      uncertaintyBps: 0,
    },
    {
      provider: "drpc-rpc",
      unit: "compute-units",
      hardLimit: 50_000_000,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: null,
      maxConcurrentStreams: null,
      uncertaintyBps: 0,
    },
    {
      provider: "validation-cloud-rpc",
      unit: "compute-units",
      hardLimit: 50_000_000,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: null,
      maxConcurrentStreams: null,
      uncertaintyBps: 0,
    },
    {
      provider: "chainstack-rpc",
      unit: "request-units",
      hardLimit: 3_000_000,
      monthlyReset: true,
      creditExpiresAt: null,
      maxConcurrentWorkers: null,
      maxConcurrentStreams: null,
      uncertaintyBps: 0,
    },
    pinaxSharedAllowancePolicy(),
  ];
}

export function quotaPolicyForProvider(provider: IngestProviderId | "uniswap-api"): ProviderQuotaPolicy {
  if (provider === "pinax-rpc" || provider === "pinax-substreams") {
    throw new DiscoveryIngestError(
      "shared-allowance-required",
      "Pinax Free uses one shared $25 allowance. Use sharedPinaxQuotaLedger().",
    );
  }
  const policy = documentedFreeQuotaPolicies().find((row) => row.provider === provider);
  if (!policy) {
    throw new DiscoveryIngestError("unknown-provider", `No documented quota policy for ${provider}.`);
  }
  return policy;
}

/** Pinax Free allowance is $25 shared across RPC, Substreams blocks, and egress. Units are not interchangeable with CU. */
export const PINAX_FREE_USD_MICRO = 25_000_000;
export const PINAX_RPC_USD_MICRO_PER_REQUEST = 6;
export const PINAX_BLOCK_USD_MICRO_PER_BLOCK = 1.75;
export const PINAX_EGRESS_USD_MICRO_PER_TIB = 150_000_000;

export function pinaxUsdMicroForRpcRequests(requests: number): number {
  return Math.ceil(requests * PINAX_RPC_USD_MICRO_PER_REQUEST);
}

export function pinaxUsdMicroForProcessedBlocks(blocks: number): number {
  return Math.ceil(blocks * PINAX_BLOCK_USD_MICRO_PER_BLOCK);
}

export function pinaxUsdMicroForEgressBytes(bytes: number): number {
  const tib = bytes / 1024 ** 4;
  return Math.ceil(tib * PINAX_EGRESS_USD_MICRO_PER_TIB);
}

export function pinaxSharedAllowancePolicy(provider: "pinax-rpc" | "pinax-substreams" = "pinax-rpc"): ProviderQuotaPolicy {
  return {
    provider,
    unit: "usd-micro",
    hardLimit: PINAX_FREE_USD_MICRO,
    monthlyReset: true,
    creditExpiresAt: null,
    maxConcurrentWorkers: 10,
    maxConcurrentStreams: 1,
    uncertaintyBps: 0,
  };
}

/** One Free $25 ledger shared by Pinax RPC, Substreams blocks, and egress. */
export class PinaxSharedQuotaLedger {
  readonly ledger: ProviderQuotaLedger;

  constructor(domain: QuotaDomain = "discovery", now: Date = new Date(), factoryToken?: typeof PINAX_SHARED_LEDGER) {
    if (factoryToken !== PINAX_SHARED_LEDGER) {
      throw new DiscoveryIngestError(
        "shared-allowance-required",
        "Pinax Free uses one shared $25 allowance. Use sharedPinaxQuotaLedger().",
      );
    }
    this.ledger = new ProviderQuotaLedger(domain, pinaxSharedAllowancePolicy(), now, PINAX_SHARED_LEDGER);
  }

  reserveRpc(requests: number, priority: RuntimePriority) {
    return this.ledger.reserve({ amount: pinaxUsdMicroForRpcRequests(requests), priority, domain: this.ledger.domain });
  }

  reserveProcessedBlocks(blocks: number, priority: RuntimePriority) {
    return this.ledger.reserve({ amount: pinaxUsdMicroForProcessedBlocks(blocks), priority, domain: this.ledger.domain });
  }

  reserveEgress(bytes: number, priority: RuntimePriority) {
    return this.ledger.reserve({ amount: pinaxUsdMicroForEgressBytes(bytes), priority, domain: this.ledger.domain });
  }
}

const pinaxSharedLedgers = new Map<QuotaDomain, PinaxSharedQuotaLedger>();

export function sharedPinaxQuotaLedger(domain: QuotaDomain = "discovery"): PinaxSharedQuotaLedger {
  const existing = pinaxSharedLedgers.get(domain);
  if (existing) return existing;
  const created = new PinaxSharedQuotaLedger(domain, new Date(), PINAX_SHARED_LEDGER);
  pinaxSharedLedgers.set(domain, created);
  return created;
}

export function resetPinaxSharedQuotaLedgersForTests(): void {
  pinaxSharedLedgers.clear();
}

export type QuotaVisibilitySnapshot = ReturnType<ProviderQuotaLedger["snapshot"]>;

/** Discovery and trading stay in separate lists. Units are never summed together. */
export function quotaVisibilityByDomain(ledgers: readonly ProviderQuotaLedger[]): {
  discovery: QuotaVisibilitySnapshot[];
  trading: QuotaVisibilitySnapshot[];
} {
  const discovery: QuotaVisibilitySnapshot[] = [];
  const trading: QuotaVisibilitySnapshot[] = [];
  for (const ledger of ledgers) {
    const snapshot = ledger.snapshot();
    if (snapshot.domain === "trading") trading.push(snapshot);
    else discovery.push(snapshot);
  }
  return { discovery, trading };
}

/** Units stay in separate buckets. CU, RU, processed blocks, egress, and USD are never summed. */
export function quotaVisibilityByUnit(
  ledgers: readonly ProviderQuotaLedger[],
): Partial<Record<QuotaUnit, QuotaVisibilitySnapshot[]>> {
  const grouped: Partial<Record<QuotaUnit, QuotaVisibilitySnapshot[]>> = {};
  for (const ledger of ledgers) {
    const snapshot = ledger.snapshot();
    const bucket = grouped[snapshot.unit] ?? [];
    bucket.push(snapshot);
    grouped[snapshot.unit] = bucket;
  }
  return grouped;
}

export function refuseUnauthorizedOverageWorkarounds(action: string): never {
  throw new DiscoveryIngestError(
    "overage-workaround-refused",
    `Unauthorized quota workaround '${action}' is refused. Duplicate accounts, key rotation, and public RPC fallback cannot bypass provider quotas.`,
  );
}
