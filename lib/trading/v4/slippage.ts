/** Integer-safe min-out from a quoted amount. Slippage is in basis points (1% = 100). */
export function amountOutMinimum(quotedOut: bigint, slippageBps: bigint): bigint {
  if (quotedOut <= 0n) throw new Error("Quoted output must be greater than zero.");
  if (slippageBps < 0n || slippageBps >= 10_000n) throw new Error("Slippage is out of range.");
  const min = (quotedOut * (10_000n - slippageBps)) / 10_000n;
  if (min === 0n) throw new Error("Minimum output would be zero. Increase the input amount.");
  return min;
}

/** UI percent (0.5, 1, 3) → bps. Not used for uint256 token values. */
export function slippagePercentToBps(slippagePercent: number): bigint {
  if (!Number.isFinite(slippagePercent) || slippagePercent <= 0 || slippagePercent >= 100) {
    throw new Error("Slippage percent is out of range.");
  }
  return BigInt(Math.round(slippagePercent * 100));
}
