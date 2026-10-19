import { SECONDARY_PAIR_METHOD } from "@/lib/agents/live/builder/strategy";
import type { ActionIdentity, ProposalRevision, ReviewCheck } from "@/lib/agents/live/review/types";
import { ReviewError } from "@/lib/agents/live/review/types";
import { bigintOrNull, check, NATIVE_REVIEW_CHAIN_ID } from "@/lib/agents/live/review/policy";
import type { ExecutionGate } from "@/lib/agents/live/review/execution-gate";

export type SourceFreshness = { name: string; freshAt: string | null; maxAgeMs: number | null };

/** Authoritative facts pinned to one common block. Missing values stay null (unknown). */
export type MarketFacts = {
  chainId: number | null;
  blockNumber: string | null;
  blockHash: string | null;
  canonical: boolean | null;
  readAt: string;
  indexCheckpoint: string | null;
  sources: SourceFreshness[];
  factory: string | null;
  pairFiNative: boolean | null;
  onchainCreator: string | null;
  indexedToken: boolean | null;
  primaryRead: "ok" | "unread";
  primaryPairId: string | null;
  primaryStatus: string | null;
  primaryGraduationRequired: boolean | null;
  quoteStatus: string | null;
  quoteOracleHealthy: boolean | null;
  existingPairRead: "ok" | "unread";
  existingPairId: string | null;
  totalSupply: string | null;
  minSeed: string | null;
  activationFee: string | null;
  secondaryTarget: string | null;
};

export type CreatorFacts = {
  wallet: string;
  walletChainId: number | null;
  baseBalance: string | null;
  quoteBalance: string | null;
  nativeGas: string | null;
  allowances: { token: string; spender: string; amount: string | null }[];
  simulation: "pass" | "ALLOWANCE_REQUIRED" | "fail" | "unavailable";
  simulationDetail: string | null;
};

export interface ReviewFactsReader {
  market(action: ActionIdentity): Promise<MarketFacts>;
  creator(action: ActionIdentity, wallet: string): Promise<CreatorFacts>;
}

/**
 * The existing chain reader is not pinned to a common block/hash, so it cannot satisfy the
 * decision freshness contract. Until a pinned reader is provided, reads fail closed.
 */
export const unavailableFactsReader: ReviewFactsReader = {
  async market() {
    throw new ReviewError("Pinned chain facts are unavailable.", 503, "FACTS_UNAVAILABLE");
  },
  async creator() {
    throw new ReviewError("Creator readiness facts are unavailable.", 503, "FACTS_UNAVAILABLE");
  },
};

function bool(id: string, label: string, value: boolean | null, pass: string, fail: string, missing: string, source: string): ReviewCheck {
  if (value == null) return check(id, label, "unavailable", missing, source);
  return check(id, label, value ? "pass" : "fail", value ? pass : fail, source);
}

/** Structural review checks. Reviewer balances and allowances are never inputs. */
export function structuralChecks(action: ActionIdentity, facts: MarketFacts, now: Date, deployment: { chainId: number; factory: string | null }): ReviewCheck[] {
  const checks: ReviewCheck[] = [];
  const base = action.baseToken.toLowerCase();
  const quote = action.quoteAsset.toLowerCase();
  checks.push(check("distinct-assets", "Two distinct assets", base !== quote ? "pass" : "fail", base !== quote ? "Base and quote are different contracts." : "Base and quote are the same asset.", "proposal"));
  if (facts.chainId == null) checks.push(check("deployment", "Supported chain and deployment", "unavailable", "Chain id was not read.", "chain"));
  else if (facts.chainId !== deployment.chainId || action.chainId !== deployment.chainId) checks.push(check("deployment", "Supported chain and deployment", "fail", `Chain ${facts.chainId} does not match deployment chain ${deployment.chainId}.`, "chain"));
  else if (!facts.factory || !deployment.factory || facts.factory.toLowerCase() !== deployment.factory.toLowerCase() || action.factory?.toLowerCase() !== deployment.factory.toLowerCase()) checks.push(check("deployment", "Supported chain and deployment", "fail", "Factory does not match the configured PairFi deployment.", "chain"));
  else checks.push(check("deployment", "Supported chain and deployment", "pass", `Chain ${facts.chainId}, factory ${facts.factory}.`, "chain"));
  const pinned = facts.blockNumber != null && facts.blockHash != null && facts.canonical === true;
  checks.push(check("block-pinned", "Reads pinned to one canonical block", pinned ? "pass" : facts.canonical === false ? "fail" : "unavailable", pinned ? `Block ${facts.blockNumber} (${facts.blockHash}).` : facts.canonical === false ? "Validation block is no longer canonical." : "Block number/hash was not recorded.", "chain"));
  const stale = facts.sources.filter((s) => s.maxAgeMs == null || s.freshAt == null || now.getTime() - Date.parse(s.freshAt) > s.maxAgeMs);
  checks.push(check("source-freshness", "Required sources are fresh", facts.sources.length === 0 ? "unavailable" : stale.length ? "unavailable" : "pass", facts.sources.length === 0 ? "No source freshness was reported." : stale.length ? `Stale or unpoliced sources: ${stale.map((s) => s.name).join(", ")}.` : "All required sources are within policy.", "indexer"));
  checks.push(bool("pairfi-native", "Base token is PairFi-native", facts.pairFiNative, "Token factory records this token.", "Token is not PairFi-native.", "Token factory read is unavailable.", "chain"));
  if (facts.onchainCreator == null || !action.creator) checks.push(check("creator-identity", "Token creator identity", "unavailable", "Token creator was not read.", "chain"));
  else checks.push(check("creator-identity", "Token creator identity", facts.onchainCreator.toLowerCase() === action.creator.toLowerCase() ? "pass" : "fail", facts.onchainCreator.toLowerCase() === action.creator.toLowerCase() ? "Recorded creator matches the factory." : "Recorded creator differs from the factory creator.", "chain"));
  checks.push(bool("indexed-token", "Token exists in the PairFi indexer", facts.indexedToken, "Indexer has this token.", "Token is not indexed.", "Indexer lookup is unavailable.", "indexer"));
  if (facts.primaryRead !== "ok") checks.push(check("primary-exists", "Primary pair exists", "unavailable", "Primary pair read is unavailable.", "chain"));
  else checks.push(check("primary-exists", "Primary pair exists", facts.primaryPairId ? "pass" : "fail", facts.primaryPairId ? `Primary pair ${facts.primaryPairId}.` : "Primary pair does not exist.", "chain"));
  if (facts.primaryGraduationRequired == null || facts.primaryStatus == null) checks.push(check("primary-graduated", "Primary graduation", "unavailable", "Primary graduation requirement is unavailable.", "chain"));
  else if (facts.primaryStatus === "PAUSED" || facts.primaryStatus === "DEPRECATED") checks.push(check("primary-graduated", "Primary graduation", "fail", `Primary market is ${facts.primaryStatus}.`, "chain"));
  else checks.push(check("primary-graduated", "Primary graduation", !facts.primaryGraduationRequired || facts.primaryStatus === "GRADUATED" ? "pass" : "fail", !facts.primaryGraduationRequired || facts.primaryStatus === "GRADUATED" ? "Graduation requirement satisfied." : "Primary market must graduate first.", "chain"));
  checks.push(bool("quote-active", "Quote asset is active", facts.quoteStatus == null ? null : facts.quoteStatus === "ACTIVE", "Quote asset is active.", `Quote status is ${facts.quoteStatus}.`, "Quote status is unavailable.", "chain"));
  checks.push(bool("quote-oracle", "Quote oracle is healthy", facts.quoteOracleHealthy, "Quote oracle is healthy.", "Quote oracle is not healthy.", "Quote oracle read is unavailable.", "oracle"));
  if (facts.existingPairRead !== "ok") checks.push(check("no-existing-pair", "Pair does not already exist", "unavailable", "Duplicate pair read is unavailable.", "chain"));
  else checks.push(check("no-existing-pair", "Pair does not already exist", facts.existingPairId ? "fail" : "pass", facts.existingPairId ? `Pair ${facts.existingPairId} already exists.` : "No matching pair exists.", "chain"));
  checks.push(check("strategy", "Supported creation strategy", action.kind === "PAIRFI_SECONDARY_PAIR" && action.method === SECONDARY_PAIR_METHOD ? "pass" : "fail", action.kind === "PAIRFI_SECONDARY_PAIR" ? `${SECONDARY_PAIR_METHOD}.` : "Unsupported creation gateway.", "proposal"));
  checks.push(check("total-supply", "Live total supply", facts.totalSupply ? "pass" : "unavailable", facts.totalSupply ? `Total supply ${facts.totalSupply}.` : "Total supply was not read.", "chain"));
  const minSeed = bigintOrNull(facts.minSeed);
  const proposedSeed = bigintOrNull(action.seedAmountRaw);
  if (minSeed == null || proposedSeed == null) checks.push(check("seed-requirement", "Proposed seed meets the minimum", "unavailable", "Minimum or proposed seed is unknown.", "chain"));
  else checks.push(check("seed-requirement", "Proposed seed meets the minimum", proposedSeed >= minSeed ? "pass" : "fail", proposedSeed >= minSeed ? `Seed ${proposedSeed} ≥ minimum ${minSeed}.` : `Seed ${proposedSeed} is below minimum ${minSeed}.`, "chain"));
  const fee = bigintOrNull(facts.activationFee);
  const ceiling = bigintOrNull(action.feeCeilingRaw);
  if (fee == null || ceiling == null) checks.push(check("activation-fee", "Activation fee within reviewed ceiling", "unavailable", "Activation fee or ceiling is unknown. It is never defaulted to zero.", "chain"));
  else checks.push(check("activation-fee", "Activation fee within reviewed ceiling", fee <= ceiling ? "pass" : "fail", fee <= ceiling ? `Fee ${fee} ≤ ceiling ${ceiling}.` : `Fee ${fee} exceeds the reviewed ceiling ${ceiling}; resubmission required.`, "chain"));
  checks.push(check("secondary-target", "Secondary graduation target", facts.secondaryTarget ? "pass" : "unavailable", facts.secondaryTarget ? `Target ${facts.secondaryTarget}.` : "Curve target was not read.", "chain"));
  return checks;
}

/** Creator readiness: repeated after approval and at handoff, for the verified creator wallet only. */
export function creatorChecks(input: {
  revision: ProposalRevision;
  structural: ReviewCheck[];
  market: MarketFacts;
  creator: CreatorFacts | null;
  verifiedCreator: boolean;
  gate: ExecutionGate;
  now: Date;
}): ReviewCheck[] {
  const { revision, creator, market } = input;
  const out: ReviewCheck[] = [];
  const structuralPass = input.structural.every((c) => c.state === "pass");
  out.push(check("structural", "Structural checks", structuralPass ? "pass" : input.structural.some((c) => c.state === "fail") ? "fail" : "unavailable", structuralPass ? "All structural checks pass." : "Structural checks need attention.", "review"));
  out.push(check("decision", "Human approval for this revision", revision.decision === "APPROVED" ? "pass" : "fail", revision.decision === "APPROVED" ? `Approved by a reviewer at ${revision.decidedAt}.` : `Decision is ${revision.decision}.`, "review"));
  const expired = input.now.getTime() >= Date.parse(revision.expiresAt);
  out.push(check("expiry", "Revision has not expired", expired ? "fail" : "pass", expired ? "Revision expired." : `Expires ${revision.expiresAt}.`, "review"));
  out.push(check("creator-verified", "Verified creator wallet", input.verifiedCreator && creator ? "pass" : "fail", input.verifiedCreator && creator ? "Connected wallet is the verified token creator." : "Connect creator wallet.", "identity"));
  if (!creator) {
    out.push(check("wallet-chain", "Wallet network", "unavailable", "Connect creator wallet.", "wallet"));
  } else {
    out.push(check("wallet-chain", "Wallet network", creator.walletChainId == null ? "unavailable" : creator.walletChainId === revision.action.chainId ? "pass" : "fail", creator.walletChainId === revision.action.chainId ? "Wallet is on the proposal chain." : "Switch network.", "wallet"));
    const seed = bigintOrNull(revision.action.seedAmountRaw);
    const baseBal = bigintOrNull(creator.baseBalance);
    out.push(check("seed-balance", "Creator seed balance", seed == null || baseBal == null ? "unavailable" : baseBal >= seed ? "pass" : "fail", seed != null && baseBal != null && baseBal >= seed ? "Creator balance covers the exact seed." : "Insufficient seed balance.", "wallet"));
    const fee = bigintOrNull(market.activationFee);
    const quoteBal = bigintOrNull(creator.quoteBalance);
    out.push(check("fee-balance", "Creator fee balance", fee == null || quoteBal == null ? "unavailable" : quoteBal >= fee ? "pass" : "fail", fee != null && quoteBal != null && quoteBal >= fee ? "Creator quote balance covers the current fee." : "Insufficient fee balance.", "wallet"));
    const gas = bigintOrNull(creator.nativeGas);
    out.push(check("native-gas", "Native gas", gas == null ? "unavailable" : gas > 0n ? "pass" : "fail", gas != null && gas > 0n ? "Creator has native gas." : "Insufficient native gas.", "wallet"));
    out.push(check("simulation", "Unsigned simulation", creator.simulation === "pass" ? "pass" : creator.simulation === "ALLOWANCE_REQUIRED" ? "unavailable" : creator.simulation === "fail" ? "fail" : "unavailable", creator.simulation === "ALLOWANCE_REQUIRED" ? "ALLOWANCE_REQUIRED: the creator must explicitly approve each required allowance first." : creator.simulationDetail ?? creator.simulation, "simulation"));
  }
  out.push(check("execution-gate", "Execution permitted in this environment", input.gate.state === "PERMITTED" ? "pass" : "fail", input.gate.reason, "config"));
  return out;
}

export const DEFAULT_REVIEW_DEPLOYMENT = { chainId: NATIVE_REVIEW_CHAIN_ID, factory: null as string | null };
