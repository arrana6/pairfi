export const PUBLIC_COPY = {
  nativeUnavailable: "Native API unavailable",
  noMarkets: "No markets yet",
  noTrades: "No trades yet",
  noChart: "No chart history",
  partialHistory: "Partial history",
  wrongNetwork: "Wrong network",
  walletRequired: "Wallet required",
  metadataUnavailable: "Metadata unavailable",
} as const;

/** Public V1 status labels. External venue names stay off this surface. */
export function publicMarketStatusLabel(status: string): string {
  if (status === "ACTIVE_CURVE") return "Bonding Curve";
  if (status === "GRADUATING") return "Graduating";
  if (status === "GRADUATED") return "Graduated";
  if (status === "PAUSED") return "Paused";
  return status;
}
