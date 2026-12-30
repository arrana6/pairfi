import { alchemyCuCost } from "../writer-rpc";
import { configuredCuPerSecond, configuredMonthlyCuCap, type DiscoveryIngestEnv } from "./config";
import { conservativeMethodCu } from "./provider-weights";
import { DiscoveryIngestError, type IngestProviderId } from "./types";

export type IngestBudgetProvider = Extract<IngestProviderId, "alchemy-rpc" | "drpc-rpc" | "validation-cloud-rpc">;

export function ingestMethodCu(provider: IngestBudgetProvider, method: string): number {
  if (provider === "alchemy-rpc") return alchemyCuCost(method);
  return conservativeMethodCu(provider, method);
}

export class DiscoveryIngestBudget {
  usedCu = 0;
  exhausted = false;

  constructor(
    private readonly cuPerSecond: number,
    private readonly monthlyCap: number | null,
    private readonly provider: IngestBudgetProvider = "alchemy-rpc",
  ) {}

  static fromEnv(env: DiscoveryIngestEnv = process.env): DiscoveryIngestBudget {
    return new DiscoveryIngestBudget(configuredCuPerSecond(env), configuredMonthlyCuCap(env));
  }

  charge(method: string, count = 1): void {
    if (this.exhausted) {
      throw new DiscoveryIngestError("budget-exhausted", "Discovery ingest budget is exhausted. Checkpoint was not moved.");
    }
    if (this.monthlyCap === 0) {
      this.exhausted = true;
      throw new DiscoveryIngestError("budget-exhausted", "Discovery ingest monthly CU cap is zero. Checkpoint was not moved.");
    }
    const cost = ingestMethodCu(this.provider, method) * count;
    if (this.monthlyCap != null && this.usedCu + cost > this.monthlyCap) {
      this.exhausted = true;
      throw new DiscoveryIngestError("budget-exhausted", "Discovery ingest monthly CU cap would be exceeded. Checkpoint was not moved.");
    }
    this.usedCu += cost;
  }

  snapshot() {
    return {
      provider: this.provider,
      unit: "compute-units" as const,
      used: this.usedCu,
      remaining: this.remaining(),
      monthlyCap: this.monthlyCap,
      exhausted: this.exhausted || this.monthlyCap === 0,
    };
  }

  remaining(): number | null {
    if (this.monthlyCap == null) return null;
    return Math.max(0, this.monthlyCap - this.usedCu);
  }

  paceHintMs(method: string): number {
    const cost = ingestMethodCu(this.provider, method);
    return Math.ceil((cost / this.cuPerSecond) * 1000);
  }
}

export function refuseNonRpcBudgetCharge(provider: IngestProviderId): never {
  throw new DiscoveryIngestError(
    "budget-provider-mismatch",
    `${provider} is not an RPC CU provider. Stream and pipeline consumption cannot be charged with Alchemy or RPC compute units.`,
  );
}

export function failClosedOnProviderThrottle(status: number | undefined, message: string): never {
  throw new DiscoveryIngestError(
    status === 429 ? "rate-limited" : "provider-error",
    `${message} Checkpoint was not moved.`,
  );
}
