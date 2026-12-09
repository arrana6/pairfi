import type { PaperAccountRecord, PaperPositionRecord, RiskPolicy } from "@/lib/dexomo/records";
import { bpsOf, lossBps, proceedsForSell, tokensForBuy, utcDate } from "@/lib/dexomo/units";

export function positionValue(position: PaperPositionRecord): bigint | null {
  let qty: bigint;
  let price: bigint;
  try {
    qty = BigInt(position.quantityRaw);
    price = BigInt(position.markPrice1e18);
  } catch {
    return null;
  }
  if (qty === 0n) return 0n;
  if (price <= 0n) return null;
  return proceedsForSell(qty, price, position.baseDecimals, 0);
}

export function equityUsdMicro(account: PaperAccountRecord, positions: PaperPositionRecord[]): bigint | null {
  let equity: bigint;
  try {
    equity = BigInt(account.cashUsdMicro);
  } catch {
    return null;
  }
  for (const position of positions) {
    const marked = positionValue(position);
    if (marked === null) return null;
    equity += marked;
  }
  return equity;
}

export type HaltCheck =
  | { ok: true; equity: bigint }
  | { ok: false; code: "UNMARKED_POSITION" | "DRAWDOWN_HALT" | "DAILY_LOSS_HALT"; message: string; equity: bigint | null };

export function checkHalts(account: PaperAccountRecord, positions: PaperPositionRecord[], policy: RiskPolicy): HaltCheck {
  const equity = equityUsdMicro(account, positions);
  if (equity === null) {
    return { ok: false, code: "UNMARKED_POSITION", message: "A paper position has no usable mark, so loss limits cannot be checked. Entries are blocked.", equity: null };
  }
  const hwm = BigInt(account.highWaterUsdMicro);
  const dayStart = BigInt(account.dayStartUsdMicro);
  if (lossBps(hwm, equity) >= BigInt(policy.drawdownHaltBps)) {
    return {
      ok: false,
      code: "DRAWDOWN_HALT",
      message: `Paper equity is at least ${policy.drawdownHaltBps / 100}% below the high-water mark. This trigger is not a guaranteed loss cap.`,
      equity,
    };
  }
  if (lossBps(dayStart, equity) >= BigInt(policy.dailyLossHaltBps)) {
    return {
      ok: false,
      code: "DAILY_LOSS_HALT",
      message: `Paper equity is at least ${policy.dailyLossHaltBps / 100}% below the UTC day-start mark. This trigger is not a guaranteed loss cap.`,
      equity,
    };
  }
  return { ok: true, equity };
}

export function rollDay(account: PaperAccountRecord, positions: PaperPositionRecord[], now: Date): PaperAccountRecord | "unmarked" {
  const today = utcDate(now);
  if (account.dayStartDate === today) return account;
  const equity = equityUsdMicro(account, positions);
  if (equity === null) return "unmarked";
  return { ...account, dayStartDate: today, dayStartUsdMicro: equity.toString() };
}

export function exposureCap(allocatedUsdMicro: bigint, policy: RiskPolicy): bigint {
  return bpsOf(allocatedUsdMicro, policy.maxExposureBps);
}

export function singleBuyCap(allocatedUsdMicro: bigint, policy: RiskPolicy): bigint {
  return bpsOf(allocatedUsdMicro, policy.maxSingleBuyBps);
}

export type FillResult = {
  account: PaperAccountRecord;
  position: PaperPositionRecord;
  amountOutRaw: string | null;
  proceedsUsdMicro: string | null;
  notionalUsdMicro: string | null;
  quantityRaw: string | null;
};

export function applyBuy(input: {
  account: PaperAccountRecord;
  position: PaperPositionRecord | null;
  pairId: string;
  notionalUsdMicro: bigint;
  price1e18: bigint;
  baseDecimals: number;
  policy: RiskPolicy;
  now: Date;
  newPositionId: string;
}): FillResult | { error: string } {
  const tokens = tokensForBuy(input.notionalUsdMicro, input.price1e18, input.baseDecimals, input.policy.slippageBps);
  if (tokens <= 0n) return { error: "Simulated output is zero at the observed price." };
  const cash = BigInt(input.account.cashUsdMicro) - input.notionalUsdMicro;
  const existingQty = input.position ? BigInt(input.position.quantityRaw) : 0n;
  const existingCost = input.position ? BigInt(input.position.costUsdMicro) : 0n;
  const position: PaperPositionRecord = {
    id: input.position?.id ?? input.newPositionId,
    accountId: input.account.id,
    pairId: input.pairId.toLowerCase(),
    quantityRaw: (existingQty + tokens).toString(),
    costUsdMicro: (existingCost + input.notionalUsdMicro).toString(),
    markPrice1e18: input.price1e18.toString(),
    baseDecimals: input.baseDecimals,
  };
  const marked = proceedsForSell(BigInt(position.quantityRaw), input.price1e18, input.baseDecimals, 0);
  const nextEquity = cash + marked;
  const hwm = BigInt(input.account.highWaterUsdMicro);
  const account: PaperAccountRecord = {
    ...input.account,
    cashUsdMicro: cash.toString(),
    highWaterUsdMicro: (nextEquity > hwm ? nextEquity : hwm).toString(),
    lastEntryAt: input.now.toISOString(),
  };
  return {
    account,
    position,
    amountOutRaw: tokens.toString(),
    proceedsUsdMicro: null,
    notionalUsdMicro: input.notionalUsdMicro.toString(),
    quantityRaw: null,
  };
}

export function applySell(input: {
  account: PaperAccountRecord;
  position: PaperPositionRecord;
  quantityRaw: bigint;
  price1e18: bigint;
  policy: RiskPolicy;
}): FillResult | { error: string } {
  const held = BigInt(input.position.quantityRaw);
  if (input.quantityRaw <= 0n || input.quantityRaw > held) return { error: "Simulated sell is larger than the paper position." };
  const proceeds = proceedsForSell(input.quantityRaw, input.price1e18, input.position.baseDecimals, input.policy.slippageBps);
  const cost = BigInt(input.position.costUsdMicro);
  const released = input.quantityRaw === held ? cost : (cost * input.quantityRaw) / held;
  const cash = BigInt(input.account.cashUsdMicro) + proceeds;
  const realized = BigInt(input.account.realizedPnlUsdMicro) + (proceeds - released);
  const position: PaperPositionRecord = {
    ...input.position,
    quantityRaw: (held - input.quantityRaw).toString(),
    costUsdMicro: (cost - released).toString(),
    markPrice1e18: input.price1e18.toString(),
  };
  const marked = positionValue(position) ?? 0n;
  const nextEquity = cash + marked;
  const hwm = BigInt(input.account.highWaterUsdMicro);
  const account: PaperAccountRecord = {
    ...input.account,
    cashUsdMicro: cash.toString(),
    realizedPnlUsdMicro: realized.toString(),
    highWaterUsdMicro: (nextEquity > hwm ? nextEquity : hwm).toString(),
  };
  return {
    account,
    position,
    amountOutRaw: null,
    proceedsUsdMicro: proceeds.toString(),
    notionalUsdMicro: null,
    quantityRaw: input.quantityRaw.toString(),
  };
}
