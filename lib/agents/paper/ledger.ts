import type { PaperAccount, PaperPosition, RiskPolicy } from "@/lib/agents/paper/types";
import { bpsOf, lossBps, proceedsForSell, tokensForBuy } from "@/lib/agents/paper/units";

export function equity(account: PaperAccount, positions: PaperPosition[]): bigint | null {
  let total = BigInt(account.cashUsdMicro);
  for (const position of positions) {
    if (BigInt(position.quantityRaw) === 0n) continue;
    const marked = proceedsForSell(BigInt(position.quantityRaw), BigInt(position.markPrice1e18), position.baseDecimals, 0);
    if (BigInt(position.markPrice1e18) <= 0n) return null;
    total += marked;
  }
  return total;
}

export function haltReason(account: PaperAccount, positions: PaperPosition[], policy: RiskPolicy): { code: string; message: string } | null {
  const marked = equity(account, positions);
  if (marked === null) return { code: "UNMARKED_POSITION", message: "A paper position has no usable mark." };
  if (lossBps(BigInt(account.highWaterUsdMicro), marked) >= BigInt(policy.drawdownHaltBps)) {
    return { code: "DRAWDOWN_HALT", message: "Paper drawdown halt triggered. This is not a guaranteed loss cap." };
  }
  if (lossBps(BigInt(account.dayStartUsdMicro), marked) >= BigInt(policy.dailyLossHaltBps)) {
    return { code: "DAILY_LOSS_HALT", message: "Paper daily-loss halt triggered. This is not a guaranteed loss cap." };
  }
  return null;
}

export function applyBuy(account: PaperAccount, position: PaperPosition | null, input: { poolId: string; tokenAddress: string; notional: bigint; price1e18: bigint; baseDecimals: number; policy: RiskPolicy; now: Date; positionId: string }): { account: PaperAccount; position: PaperPosition; amountOutRaw: string } | { error: string } {
  const tokens = tokensForBuy(input.notional, input.price1e18, input.baseDecimals, input.policy.slippageBps);
  if (tokens <= 0n) return { error: "Simulated output is zero." };
  const qty = (position ? BigInt(position.quantityRaw) : 0n) + tokens;
  const cost = (position ? BigInt(position.costUsdMicro) : 0n) + input.notional;
  const next: PaperPosition = {
    id: position?.id ?? input.positionId,
    accountId: account.id,
    tokenAddress: input.tokenAddress,
    poolId: input.poolId,
    quantityRaw: qty.toString(),
    costUsdMicro: cost.toString(),
    markPrice1e18: input.price1e18.toString(),
    baseDecimals: input.baseDecimals,
  };
  const cash = BigInt(account.cashUsdMicro) - input.notional;
  const marked = proceedsForSell(qty, input.price1e18, input.baseDecimals, 0);
  const hwm = BigInt(account.highWaterUsdMicro);
  return {
    amountOutRaw: tokens.toString(),
    position: next,
    account: {
      ...account,
      cashUsdMicro: cash.toString(),
      highWaterUsdMicro: (cash + marked > hwm ? cash + marked : hwm).toString(),
      lastEntryAt: input.now.toISOString(),
      version: account.version + 1,
    },
  };
}

export function poolCost(positions: PaperPosition[], poolId: string): bigint {
  return positions.filter((row) => row.poolId === poolId).reduce((sum, row) => sum + BigInt(row.costUsdMicro), 0n);
}

export function tokenCost(positions: PaperPosition[], token: string): bigint {
  return positions.filter((row) => row.tokenAddress === token).reduce((sum, row) => sum + BigInt(row.costUsdMicro), 0n);
}

export function buyCap(allocated: bigint, policy: RiskPolicy): bigint {
  return bpsOf(allocated, policy.maxSingleBuyBps);
}
