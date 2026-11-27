import { createHash } from "node:crypto";

export type CompareOp = "gte" | "lte";

export type ExitSize = "full" | "half" | "remainder";

export type Condition =
  | { type: "price_threshold"; op: CompareOp; priceUsd: string }
  | { type: "percent_change"; window: "24h"; op: CompareOp; percent: string }
  | { type: "volume_threshold"; metric: "volume24hUsd" | "liquidityUsd"; op: CompareOp; value: string }
  | { type: "volume_multiple"; window: "15m"; multiple: string }
  | { type: "moving_average_breakout"; period: number; direction: "above" | "below" }
  | { type: "stop_loss"; percent: string }
  | { type: "take_profit"; percent: string }
  | { type: "verified_listing"; marketId?: string }
  | { type: "kol_post"; handle?: string; topic?: string }
  | { type: "confirmed_wallet_sale"; wallet?: string; marketId?: string };

export type ConditionGroup = {
  op: "all" | "any";
  conditions: Condition[];
};

export type ExitOrder = { side: "SELL"; size: ExitSize; slippageBps: number };

export type ExitLeg = {
  id: string;
  when: ConditionGroup;
  order: ExitOrder;
};

export type Strategy = {
  version: 1;
  name: string;
  run: "once" | "repeat";
  watch: {
    markets: string[];
    events: Array<"verified_listing" | "kol_post" | "confirmed_wallet_sale">;
  };
  entry: {
    when: ConditionGroup;
    order: { side: "BUY"; notionalUsd: string; slippageBps: number };
  };
  exit: {
    when: ConditionGroup;
    order: ExitOrder;
  };
  /** When set, the worker evaluates these legs in order instead of the single exit. */
  exits?: ExitLeg[];
};

const CONDITION_TYPES = new Set([
  "price_threshold",
  "percent_change",
  "volume_threshold",
  "volume_multiple",
  "moving_average_breakout",
  "stop_loss",
  "take_profit",
  "verified_listing",
  "kol_post",
  "confirmed_wallet_sale",
]);

export function parseStrategy(value: unknown): Strategy {
  if (!value || typeof value !== "object") throw new Error("Strategy must be an object");
  const strategy = value as Strategy;
  if (strategy.version !== 1) throw new Error("Strategy version must be 1");
  if (strategy.run !== "once" && strategy.run !== "repeat") throw new Error("Strategy run must be once or repeat");
  if (!strategy.name?.trim()) throw new Error("Strategy name is required");
  if (!strategy.watch?.markets?.length) throw new Error("Strategy must watch at least one market");
  validateGroup(strategy.entry?.when, "entry");
  validateGroup(strategy.exit?.when, "exit");
  if (strategy.entry.order.side !== "BUY") throw new Error("Entry orders are buys");
  assertExitOrder(strategy.exit.order, "exit");
  assertBps(strategy.entry.order.slippageBps);
  if (!/^\d+(\.\d+)?$/.test(strategy.entry.order.notionalUsd)) throw new Error("Entry notional is invalid");
  if (strategy.exits) {
    if (!Array.isArray(strategy.exits) || strategy.exits.length === 0) throw new Error("exits must be a non-empty list");
    const ids = new Set<string>();
    for (const leg of strategy.exits) {
      if (!leg?.id?.trim() || ids.has(leg.id)) throw new Error("Each exit leg needs a unique id");
      ids.add(leg.id);
      validateGroup(leg.when, `exit ${leg.id}`);
      assertExitOrder(leg.order, `exit ${leg.id}`);
    }
  }
  return strategy;
}

const EXIT_SIZES = new Set(["full", "half", "remainder"]);

function assertExitOrder(order: ExitOrder, label: string): void {
  if (!order || order.side !== "SELL" || !EXIT_SIZES.has(order.size)) {
    throw new Error(`${label} orders are sells of size full, half, or remainder`);
  }
  assertBps(order.slippageBps);
}

function validateGroup(group: ConditionGroup, label: string): void {
  if (!group || (group.op !== "all" && group.op !== "any") || !Array.isArray(group.conditions) || group.conditions.length === 0) {
    throw new Error(`${label} conditions must be a non-empty all/any group`);
  }
  for (const condition of group.conditions) {
    if (!condition || !CONDITION_TYPES.has(condition.type)) {
      throw new Error(`${label} has an unknown condition`);
    }
    if (condition.type === "moving_average_breakout" && (!Number.isInteger(condition.period) || condition.period < 2)) {
      throw new Error("Moving average period must be an integer >= 2");
    }
    if (condition.type === "volume_multiple") {
      if (condition.window !== "15m" || !/^\d+(\.\d+)?$/.test(condition.multiple) || Number(condition.multiple) <= 0) {
        throw new Error("volume_multiple requires a 15m window and a positive multiple");
      }
    }
  }
}

function assertBps(value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > 3_000) {
    throw new Error("Slippage bps must be an integer from 0 to 3000");
  }
}

export type StrategyEvent = {
  id: string;
  kind: string;
  pairId: string;
  verified: boolean;
  observedAt: string;
  payload: Record<string, unknown>;
  sourceLabel: string;
};

export type MarketSnapshot = {
  pairId: string;
  priceUsdMicro: bigint;
  change24hBps: number;
  volume24hUsdMicro: bigint;
  liquidityUsdMicro: bigint;
  closesUsdMicro: bigint[];
  volume15mUsdMicro: bigint;
  volumePrev15mUsdMicro: bigint;
  observedAt: string | null;
  position: { id: string; quantity: bigint; avgEntryUsdMicro: bigint } | null;
  events: StrategyEvent[];
};

export type FiredCondition = {
  key: string;
  type: Condition["type"];
  detail: string;
};

export type GroupResult = { ok: boolean; fired: FiredCondition[] };

export function strategyHash(strategy: Strategy): string {
  return createHash("sha256").update(canonical(strategy)).digest("hex");
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
