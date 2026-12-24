import { alchemyCuCost } from "../writer-rpc";
import { configuredCuPerSecond, configuredMonthlyCuCap, type DiscoveryIngestEnv } from "./config";
import { DiscoveryIngestError } from "./types";

export class DiscoveryIngestBudget {
  usedCu = 0;
  exhausted = false;

  constructor(
    private readonly cuPerSecond: number,
    private readonly monthlyCap: number | null,
  ) {}

  static fromEnv(env: DiscoveryIngestEnv = process.env): DiscoveryIngestBudget {
    return new DiscoveryIngestBudget(configuredCuPerSecond(env), configuredMonthlyCuCap(env));
  }

  charge(method: string, count = 1): void {
    if (this.exhausted) {
      throw new DiscoveryIngestError("budget-exhausted", "Discovery ingest budget is exhausted. Checkpoint was not moved.");
    }
    const cost = alchemyCuCost(method) * count;
    if (this.monthlyCap != null && this.usedCu + cost > this.monthlyCap) {
      this.exhausted = true;
      throw new DiscoveryIngestError("budget-exhausted", "Discovery ingest monthly CU cap would be exceeded. Checkpoint was not moved.");
    }
    this.usedCu += cost;
  }

  remaining(): number | null {
    if (this.monthlyCap == null) return null;
    return Math.max(0, this.monthlyCap - this.usedCu);
  }

  paceHintMs(method: string): number {
    const cost = alchemyCuCost(method);
    return Math.ceil((cost / this.cuPerSecond) * 1000);
  }
}

export function failClosedOnProviderThrottle(status: number | undefined, message: string): never {
  throw new DiscoveryIngestError(
    status === 429 ? "rate-limited" : "provider-error",
    `${message} Checkpoint was not moved.`,
  );
}
