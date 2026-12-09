/**
 * LEGAL-REVIEW PLACEHOLDER copy.
 * These documents are not final terms. Counsel must replace them before any real-money use.
 * A browser checkbox is not authorization; the server stores a consent row only for a verified session.
 */

export const LEGAL_BUNDLE_VERSION = "legal-bundle.placeholder.v1";

export const LEGAL_DOCUMENTS = [
  {
    id: "legal.tos.placeholder",
    version: "v1",
    title: "Terms of Service",
    text: [
      "LEGAL-REVIEW PLACEHOLDER. This is not a finished Terms of Service and has not been approved by counsel.",
      "PairFi is showing this placeholder so the product can record which draft a wallet accepted. It does not create a live-trading agreement.",
      "Manual trading, when it is available on a pair page, still requires you to approve each wallet transaction. Trading Agent proposals and Auto Pilot cycles in this release are paper simulations. They do not transfer tokens.",
      "Replace this entire document before any production use that involves real funds.",
    ].join("\n\n"),
  },
  {
    id: "legal.financial-risk.placeholder",
    version: "v1",
    title: "Financial Risk Disclosure",
    text: [
      "LEGAL-REVIEW PLACEHOLDER. This is not a finished risk disclosure and has not been approved by counsel.",
      "You can lose 100% of the funds you later commit to a live strategy. Virtual capital on this screen is not a balance of real assets and is not insured.",
      "A pool that passes a verified-liquidity checklist is not a safe token and is not a promise that you can exit. Prices, liquidity, and oracle status can change or be missing.",
      "Nothing here is financial, legal, or tax advice, and nothing is a promise of profit.",
    ].join("\n\n"),
  },
  {
    id: "legal.autonomous-trading-risk.placeholder",
    version: "v1",
    title: "Autonomous Trading Risk",
    text: [
      "LEGAL-REVIEW PLACEHOLDER. This is not a finished autonomous-trading disclosure and has not been approved by counsel.",
      "If live Auto Pilot is ever enabled in a later release, it may execute losing trades without asking you to confirm each transaction. This release does not do that. Live execution is disabled.",
      "Stop-loss, daily-loss, and drawdown settings do not guarantee a maximum loss. They are provisional halt triggers for the paper ledger. They are not a cap on real losses.",
      "Authorization is versioned, expires, and is separate from these Terms. You can pause or stop a paper strategy. Stopping does not undo a simulation that already settled in the paper ledger.",
    ].join("\n\n"),
  },
] as const;

export type LegalDocumentId = (typeof LEGAL_DOCUMENTS)[number]["id"];

export const REQUIRED_ACKNOWLEDGEMENTS = [
  {
    key: "mayLoseAllCommittedFunds",
    label: "I understand I can lose 100% of the funds committed to a strategy.",
  },
  {
    key: "verifiedLiquidityDoesNotGuaranteeSafetyOrExit",
    label: "I understand verified liquidity does not guarantee token safety or that I can exit.",
  },
  {
    key: "autonomousTradesCanLoseWithoutPerTxConfirmation",
    label: "I understand autonomous trading can execute losing trades without per-transaction confirmation.",
  },
  {
    key: "stopLossDoesNotGuaranteeMaxLoss",
    label: "I understand stop-loss and drawdown settings do not guarantee a maximum loss.",
  },
  {
    key: "acceptTermsOfService",
    label: "I accept the Terms of Service placeholder shown above.",
  },
  {
    key: "acceptFinancialRiskDisclosure",
    label: "I accept the Financial Risk Disclosure placeholder shown above.",
  },
  {
    key: "acceptAutonomousTradingRisk",
    label: "I accept the Autonomous Trading Risk placeholder shown above.",
  },
] as const;

export type AcknowledgementKey = (typeof REQUIRED_ACKNOWLEDGEMENTS)[number]["key"];

export type AcknowledgementMap = Record<AcknowledgementKey, boolean>;

export function emptyAcknowledgements(): AcknowledgementMap {
  return {
    mayLoseAllCommittedFunds: false,
    verifiedLiquidityDoesNotGuaranteeSafetyOrExit: false,
    autonomousTradesCanLoseWithoutPerTxConfirmation: false,
    stopLossDoesNotGuaranteeMaxLoss: false,
    acceptTermsOfService: false,
    acceptFinancialRiskDisclosure: false,
    acceptAutonomousTradingRisk: false,
  };
}

export function acknowledgementErrors(value: Partial<AcknowledgementMap> | null | undefined): string[] {
  const errors: string[] = [];
  for (const item of REQUIRED_ACKNOWLEDGEMENTS) {
    if (!value || value[item.key] !== true) errors.push(`Acknowledgement required: ${item.label}`);
  }
  return errors;
}

export function documentErrors(submitted: { id: string; version: string }[] | null | undefined): string[] {
  if (!submitted || submitted.length !== LEGAL_DOCUMENTS.length) {
    return ["All three placeholder legal documents must be submitted with their current ids and versions."];
  }
  const errors: string[] = [];
  for (const doc of LEGAL_DOCUMENTS) {
    const match = submitted.find((item) => item.id === doc.id && item.version === doc.version);
    if (!match) errors.push(`Missing current document ${doc.id} ${doc.version}.`);
  }
  return errors;
}
