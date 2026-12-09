export const LEGAL_BUNDLE_VERSION = "legal-bundle.placeholder.v1";

export const LEGAL_DOCUMENTS = [
  {
    id: "legal.tos.placeholder",
    version: "v1",
    title: "Terms of Service",
    text: "LEGAL-REVIEW PLACEHOLDER. This is not a finished Terms of Service. Paper simulations do not move tokens. Replace this document before any real-money use.",
  },
  {
    id: "legal.financial-risk.placeholder",
    version: "v1",
    title: "Financial Risk Disclosure",
    text: "LEGAL-REVIEW PLACEHOLDER. You can lose 100% of funds later committed to a live strategy. Verified liquidity does not guarantee token safety or an exit. Virtual capital is not a real balance.",
  },
  {
    id: "legal.autonomous-trading-risk.placeholder",
    version: "v1",
    title: "Autonomous Trading Risk",
    text: "LEGAL-REVIEW PLACEHOLDER. A later live Auto Pilot could execute losing trades without per-trade confirmation. This release does not. Stop-loss and drawdown settings do not guarantee a maximum loss.",
  },
] as const;

export const REQUIRED_ACKS = [
  "mayLoseAllCommittedFunds",
  "verifiedLiquidityDoesNotGuaranteeSafetyOrExit",
  "autonomousTradesCanLoseWithoutPerTxConfirmation",
  "stopLossDoesNotGuaranteeMaxLoss",
  "acceptTermsOfService",
  "acceptFinancialRiskDisclosure",
  "acceptAutonomousTradingRisk",
] as const;

export type AckKey = (typeof REQUIRED_ACKS)[number];

export function consentErrors(acks: Partial<Record<AckKey, boolean>> | null | undefined): string[] {
  return REQUIRED_ACKS.filter((key) => !acks || acks[key] !== true).map((key) => `Acknowledgement required: ${key}`);
}
