export type CompareOp = "gte" | "lte";

export type Condition =
  | { type: "price_threshold"; op: CompareOp; priceUsd: string }
  | { type: "percent_change"; window: "24h"; op: CompareOp; percent: string }
  | { type: "volume_threshold"; metric: "volume24hUsd" | "liquidityUsd"; op: CompareOp; value: string }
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
    order: { side: "SELL"; size: "full"; slippageBps: number };
  };
};

const CONDITION_TYPES = new Set([
  "price_threshold",
  "percent_change",
  "volume_threshold",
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
  if (strategy.exit.order.side !== "SELL" || strategy.exit.order.size !== "full") {
    throw new Error("Exit orders are full sells");
  }
  assertBps(strategy.entry.order.slippageBps);
  assertBps(strategy.exit.order.slippageBps);
  if (!/^\d+(\.\d+)?$/.test(strategy.entry.order.notionalUsd)) throw new Error("Entry notional is invalid");
  return strategy;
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
  position: { id: string; quantity: bigint; avgEntryUsdMicro: bigint } | null;
  events: StrategyEvent[];
};

export type FiredCondition = {
  key: string;
  type: Condition["type"];
  detail: string;
};

export type GroupResult = { ok: boolean; fired: FiredCondition[] };
