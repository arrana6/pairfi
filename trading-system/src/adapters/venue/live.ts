import { TradingError } from "../../domain/errors.ts";
import { liveAutonomousGate, type ExecutionFlags } from "../../config.ts";
import type { ExecutionVenue, FillReceipt, SubmitRequest } from "./types.ts";

/**
 * Robinhood Chain execution venue. Milestone 1 does not broadcast transactions.
 * submit() is unreachable from autonomous trading until the live gate is open,
 * and even then it refuses rather than pretending a paper fill is a live fill.
 */
export class LiveRobinhoodVenue implements ExecutionVenue {
  readonly kind = "live" as const;
  readonly label = "robinhood-chain-execution.unwired";
  submissions = 0;
  private readonly flags: ExecutionFlags;

  constructor(flags: ExecutionFlags) {
    this.flags = flags;
  }

  getReceipt(): FillReceipt | null {
    return null;
  }

  submit(_request: SubmitRequest): FillReceipt {
    const gate = liveAutonomousGate(this.flags);
    if (!gate.ok) {
      throw new TradingError("LIVE_AUTONOMOUS_GATE_CLOSED", gate.unmet.join("; "), 403, { unmet: gate.unmet });
    }
    throw new TradingError(
      "LIVE_VENUE_UNAVAILABLE",
      "Live gates passed, but the Robinhood Chain production broadcaster and scoped wallet delegation adapter are not wired. No transaction was submitted.",
      409,
    );
  }
}
