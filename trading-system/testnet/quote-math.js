export function poolFee(amountIn, feePips) {
  return amountIn * BigInt(feePips) / 1_000_000n;
}

export function minimumReceived(amountOut, slippageBps) {
  return amountOut * (10_000n - BigInt(slippageBps)) / 10_000n;
}
