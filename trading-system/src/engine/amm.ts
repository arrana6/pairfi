/** Constant-product swap with a fee taken in the input token, matching Uniswap V2 getAmountOut. */
export function amountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps: number): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const feeDenom = 10_000n;
  const amountInWithFee = amountIn * (feeDenom - BigInt(feeBps));
  return (amountInWithFee * reserveOut) / (reserveIn * feeDenom + amountInWithFee);
}

export function quotedFee(amountIn: bigint, feeBps: number): bigint {
  return (amountIn * BigInt(feeBps)) / 10_000n;
}

export function applySlippage(amountOut: bigint, slippageBps: number): bigint {
  return (amountOut * BigInt(10_000 - slippageBps)) / 10_000n;
}
