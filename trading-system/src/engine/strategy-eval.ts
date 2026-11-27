import type { Condition, FiredCondition, GroupResult, MarketSnapshot } from "../domain/strategy.ts";
import { compare, parseUsd } from "../domain/units.ts";

export function evaluateGroup(group: { op: "all" | "any"; conditions: Condition[] }, snapshot: MarketSnapshot): GroupResult {
  const fired: FiredCondition[] = [];
  for (const condition of group.conditions) {
    const match = evaluateCondition(condition, snapshot);
    if (match) fired.push(match);
  }
  const ok = group.op === "all" ? fired.length === group.conditions.length : fired.length > 0;
  return { ok, fired: ok ? fired : [] };
}

function evaluateCondition(condition: Condition, snapshot: MarketSnapshot): FiredCondition | null {
  switch (condition.type) {
    case "price_threshold": {
      const target = parseUsd(condition.priceUsd);
      if (!compare(condition.op, snapshot.priceUsdMicro, target)) return null;
      return { type: condition.type, key: `price_threshold:${condition.op}:${condition.priceUsd}`, detail: `price ${condition.op} ${condition.priceUsd}` };
    }
    case "percent_change": {
      const targetBps = percentToBps(condition.percent);
      const left = BigInt(snapshot.change24hBps);
      if (!compare(condition.op, left, targetBps)) return null;
      return { type: condition.type, key: `percent_change:24h:${condition.op}:${condition.percent}`, detail: `24h change ${condition.op} ${condition.percent}%` };
    }
    case "volume_threshold": {
      const target = parseUsd(condition.value);
      const left = condition.metric === "volume24hUsd" ? snapshot.volume24hUsdMicro : snapshot.liquidityUsdMicro;
      if (!compare(condition.op, left, target)) return null;
      return {
        type: condition.type,
        key: `volume_threshold:${condition.metric}:${condition.op}:${condition.value}`,
        detail: `${condition.metric} ${condition.op} ${condition.value}`,
      };
    }
    case "volume_multiple": {
      const previous = snapshot.volumePrev15mUsdMicro;
      const current = snapshot.volume15mUsdMicro;
      if (previous <= 0n || current <= 0n) return null;
      const multiple = parseMultiple(condition.multiple);
      if (current * 10_000n < previous * multiple) return null;
      return {
        type: condition.type,
        key: `volume_multiple:15m:${condition.multiple}`,
        detail: `15m volume ${formatMultiple(current, previous)}x the previous 15m bucket, threshold ${condition.multiple}x`,
      };
    }
    case "moving_average_breakout": {
      const closes = snapshot.closesUsdMicro;
      if (closes.length < condition.period) return null;
      const window = closes.slice(-condition.period);
      const average = window.reduce((sum, value) => sum + value, 0n) / BigInt(condition.period);
      const price = closes[closes.length - 1];
      const pass = condition.direction === "above" ? price > average : price < average;
      if (!pass) return null;
      return {
        type: condition.type,
        key: `moving_average_breakout:${condition.period}:${condition.direction}`,
        detail: `price ${condition.direction} SMA${condition.period}`,
      };
    }
    case "stop_loss":
    case "take_profit": {
      if (!snapshot.position) return null;
      const bps = percentToBps(condition.percent);
      const entry = snapshot.position.avgEntryUsdMicro;
      const target = condition.type === "take_profit" ? (entry * (10_000n + bps)) / 10_000n : (entry * (10_000n - bps)) / 10_000n;
      const pass = condition.type === "take_profit" ? snapshot.priceUsdMicro >= target : snapshot.priceUsdMicro <= target;
      if (!pass) return null;
      return { type: condition.type, key: `${condition.type}:${condition.percent}`, detail: `${condition.type} ${condition.percent}%` };
    }
    case "verified_listing":
    case "kol_post":
    case "confirmed_wallet_sale": {
      const event = snapshot.events.find((item) => matchesEvent(condition, item, snapshot.pairId));
      if (!event) return null;
      return { type: condition.type, key: `${condition.type}:${event.id}`, detail: `${condition.type} ${event.id}` };
    }
    default:
      return null;
  }
}

function matchesEvent(condition: Extract<Condition, { type: "verified_listing" | "kol_post" | "confirmed_wallet_sale" }>, event: MarketSnapshot["events"][number], pairId: string): boolean {
  if (!event.verified || event.kind !== condition.type || event.pairId.toLowerCase() !== pairId.toLowerCase()) return false;
  if ("marketId" in condition && condition.marketId && condition.marketId.toLowerCase() !== event.pairId.toLowerCase()) return false;
  if (condition.type === "kol_post") {
    const handle = String(event.payload.handle ?? "").replace(/^@/, "").toLowerCase();
    const text = `${event.payload.topic ?? ""} ${event.payload.text ?? ""}`.toLowerCase();
    if (condition.handle && handle !== condition.handle.replace(/^@/, "").toLowerCase()) return false;
    if (condition.topic && !text.includes(condition.topic.toLowerCase())) return false;
  }
  if (condition.type === "confirmed_wallet_sale" && condition.wallet) {
    const wallet = String(event.payload.wallet ?? "").toLowerCase();
    if (wallet !== condition.wallet.toLowerCase()) return false;
  }
  return true;
}

function parseMultiple(multiple: string): bigint {
  if (!/^\d+(\.\d+)?$/.test(multiple)) throw new Error(`Invalid multiple "${multiple}"`);
  const [whole, frac = ""] = multiple.split(".");
  const fraction = (frac + "0000").slice(0, 4);
  return BigInt(whole) * 10_000n + BigInt(fraction);
}

function formatMultiple(current: bigint, previous: bigint): string {
  const scaled = (current * 100n) / previous;
  return `${scaled / 100n}.${(scaled % 100n).toString().padStart(2, "0")}`;
}

function percentToBps(percent: string): bigint {
  if (!/^\d+(\.\d+)?$/.test(percent)) throw new Error(`Invalid percent "${percent}"`);
  const [whole, frac = ""] = percent.split(".");
  const fraction = (frac + "00").slice(0, 2);
  return BigInt(whole) * 100n + BigInt(fraction);
}

export function signalFingerprint(fired: { key: string }[]): string {
  return fired.map((item) => item.key).sort().join("|");
}
