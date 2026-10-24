/** Authoritative preflight over a chain snapshot. Values are never defaulted here. */

export type MarketStatusName =
  | "NONE"
  | "CREATED"
  | "ACTIVE_CURVE"
  | "GRADUATING"
  | "GRADUATED"
  | "PAUSED"
  | "DEPRECATED";

export type AssetStatusName = "NONE" | "PENDING" | "ACTIVE" | "PAUSED" | "DEPRECATED";

export type CheckState = "pass" | "fail" | "unavailable";

export type PreflightCheck = {
  id: string;
  label: string;
  state: CheckState;
  detail: string;
};

export type ChainSnapshot = {
  chainId: number | null;
  expectedChainId: number;
  baseToken: string;
  quoteAsset: string;
  caller: string | null;
  pairFiNative: boolean | null;
  indexedToken: boolean | null;
  creator: string | null;
  primaryRead: "ok" | "unread";
  primaryPairId: string | null;
  primaryStatus: MarketStatusName | null;
  primaryGraduationRequired: boolean | null;
  quoteStatus: AssetStatusName | null;
  quoteOracleHealthy: boolean | null;
  duplicatePair: boolean | null;
  callerIsCreator: boolean | null;
  callerIsAssetManager: boolean | null;
  callerIsSuperAdmin: boolean | null;
  totalSupply: string | null;
  minSeed: string | null;
  seedBps: number | null;
  tokenBalance: string | null;
  activationFee: string | null;
  feeBalance: string | null;
  secondaryGraduationTarget: string | null;
  simulationPrepared: boolean | null;
  simulationError: string | null;
  /** Live reads always leave this false. A true value fails closed. */
  agentSignerRequested: boolean;
  /**
   * Creation-only reads. Pair Builder snapshots omit them, and those checks stay out of that report.
   * Secondary-pair creation always sets them so an unread preview, seed, or contract set cannot pass.
   */
  previewState?: PreviewState | null;
  previewQuote?: string | null;
  previewSeed?: string | null;
  contractsReady?: boolean | null;
  chosenSeed?: string | null;
};

export type PreviewState = "unread" | "failed" | "stale" | "ready";

export type PreflightReport = {
  checks: PreflightCheck[];
  eligible: boolean;
  blocking: string[];
};

export function evaluatePreflight(snapshot: ChainSnapshot): PreflightReport {
  const checks: PreflightCheck[] = [
    flag("pairfi-native", "Base token is PairFi-native", snapshot.pairFiNative, "Token factory records this creator token.", "Token is not PairFi-native.", "Token factory read is unavailable."),
    flag("indexer-token", "Token exists in the PairFi indexer", snapshot.indexedToken, "Indexer has this token.", "Token is not in the PairFi indexer.", "Indexer token lookup is unavailable."),
    primaryExists(snapshot),
    primaryStatus(snapshot),
    primaryGraduated(snapshot),
    flag("quote-active", "Quote asset is active", snapshot.quoteStatus == null ? null : snapshot.quoteStatus === "ACTIVE", "Quote asset is active.", `Quote status is ${snapshot.quoteStatus ?? "unknown"}.`, "Quote status read is unavailable."),
    flag("quote-oracle", "Quote oracle is healthy", snapshot.quoteOracleHealthy, "Quote oracle is healthy.", "Quote oracle is not healthy.", "Quote oracle read is unavailable."),
    flag("duplicate-pair", "Pair does not already exist", snapshot.duplicatePair == null ? null : snapshot.duplicatePair === false, "This base and quote pair is not registered.", "Pair already exists.", "Duplicate pair read is unavailable."),
    callerEligible(snapshot),
    present("total-supply", "Live total supply", snapshot.totalSupply, `Live total supply is ${snapshot.totalSupply} base units.`),
    seedRequirement(snapshot),
    compareCheck("token-balance", "Creator token balance covers the seed", snapshot.tokenBalance, snapshot.minSeed, "Wallet token balance covers the on-chain minimum seed.", "Wallet token balance is below the on-chain minimum seed.", "Token balance or seed requirement is unavailable."),
    present("activation-fee", "Activation fee from chain", snapshot.activationFee, `Activation fee from chain is ${snapshot.activationFee} quote base units.`),
    feeBalance(snapshot),
    present("secondary-target", "Secondary graduation target from chain", snapshot.secondaryGraduationTarget, `Secondary graduation target from chain is ${snapshot.secondaryGraduationTarget} quote base units.`),
    chainCheck(snapshot),
    simulation(snapshot),
    creatorSigns(snapshot),
    ...(snapshot.previewState !== undefined ? [quotePreview(snapshot)] : []),
    ...(snapshot.contractsReady !== undefined ? [flag("contracts", "Contract addresses", snapshot.contractsReady, "Factory, registries, oracle, base token, and quote asset are configured.", "A required contract address is missing or zero.", "Contract addresses were not read.")] : []),
    ...(snapshot.chosenSeed !== undefined ? [chosenSeed(snapshot)] : []),
  ];
  const blocking = checks.filter((check) => check.state !== "pass").map((check) => check.id);
  return { checks, eligible: blocking.length === 0, blocking };
}

function flag(id: string, label: string, value: boolean | null, pass: string, fail: string, missing: string): PreflightCheck {
  if (value == null) return { id, label, state: "unavailable", detail: missing };
  return { id, label, state: value ? "pass" : "fail", detail: value ? pass : fail };
}

function present(id: string, label: string, value: string | null, pass: string): PreflightCheck {
  if (value == null || value === "") return { id, label, state: "unavailable", detail: `${label} was not read from chain.` };
  return { id, label, state: "pass", detail: pass };
}

function primaryExists(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.primaryRead !== "ok") {
    return { id: "primary-exists", label: "Primary pair exists", state: "unavailable", detail: "Primary pair read is unavailable." };
  }
  if (!snapshot.primaryPairId) {
    return { id: "primary-exists", label: "Primary pair exists", state: "fail", detail: "Primary pair does not exist." };
  }
  return { id: "primary-exists", label: "Primary pair exists", state: "pass", detail: `Primary pair ${snapshot.primaryPairId} exists.` };
}

function primaryStatus(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.primaryRead !== "ok" || !snapshot.primaryStatus || snapshot.primaryStatus === "NONE") {
    return { id: "primary-status", label: "Primary pair status", state: "unavailable", detail: "Primary pair status is unavailable." };
  }
  return { id: "primary-status", label: "Primary pair status", state: "pass", detail: `Primary pair status is ${snapshot.primaryStatus}.` };
}

function primaryGraduated(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.primaryGraduationRequired == null || snapshot.primaryStatus == null) {
    return { id: "primary-graduated", label: "Primary graduation", state: "unavailable", detail: "Primary graduation requirement is unavailable." };
  }
  if (!snapshot.primaryGraduationRequired) {
    return { id: "primary-graduated", label: "Primary graduation", state: "pass", detail: "Chain does not currently require primary graduation." };
  }
  if (snapshot.primaryStatus === "GRADUATED") {
    return { id: "primary-graduated", label: "Primary graduation", state: "pass", detail: "Primary pair is graduated." };
  }
  return {
    id: "primary-graduated",
    label: "Primary graduation",
    state: "fail",
    detail: "Primary market must graduate before an additional pair can be created.",
  };
}

function callerEligible(snapshot: ChainSnapshot): PreflightCheck {
  const allowed = snapshot.callerIsCreator === true || snapshot.callerIsAssetManager === true || snapshot.callerIsSuperAdmin === true;
  if (allowed) {
    return { id: "caller-eligible", label: "Caller can sign", state: "pass", detail: "Caller is the token creator or an authorized PairFi admin." };
  }
  if (!snapshot.caller || snapshot.callerIsCreator == null || snapshot.callerIsAssetManager == null || snapshot.callerIsSuperAdmin == null) {
    return { id: "caller-eligible", label: "Caller can sign", state: "unavailable", detail: "Connect the creator or admin wallet so Pair Builder can check the signer." };
  }
  return { id: "caller-eligible", label: "Caller can sign", state: "fail", detail: "Caller is not the token creator, an asset manager, or a super admin." };
}

function seedRequirement(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.minSeed == null) {
    return { id: "seed-requirement", label: "Seed requirement from chain", state: "unavailable", detail: "On-chain minimum seed was not read." };
  }
  const percent = snapshot.seedBps == null ? "" : ` (${snapshot.seedBps / 100}% of live total supply)`;
  return {
    id: "seed-requirement",
    label: "Seed requirement from chain",
    state: "pass",
    detail: `On-chain minimum seed is ${snapshot.minSeed} base units${percent}.`,
  };
}

function feeBalance(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.activationFee == null) {
    return { id: "fee-balance", label: "Activation-fee balance", state: "unavailable", detail: "Activation fee was not read, so the fee balance cannot be checked." };
  }
  let fee: bigint;
  try {
    fee = BigInt(snapshot.activationFee);
  } catch {
    return { id: "fee-balance", label: "Activation-fee balance", state: "unavailable", detail: "Activation fee could not be parsed." };
  }
  if (fee === 0n) {
    return { id: "fee-balance", label: "Activation-fee balance", state: "pass", detail: "Activation fee from chain is zero." };
  }
  if (snapshot.feeBalance == null) {
    return { id: "fee-balance", label: "Activation-fee balance", state: "unavailable", detail: "Quote balance for the activation fee was not read." };
  }
  try {
    const enough = BigInt(snapshot.feeBalance) >= fee;
    return {
      id: "fee-balance",
      label: "Activation-fee balance",
      state: enough ? "pass" : "fail",
      detail: enough ? "Wallet quote balance covers the activation fee." : "Activation-fee balance is insufficient.",
    };
  } catch {
    return { id: "fee-balance", label: "Activation-fee balance", state: "unavailable", detail: "Activation-fee balance could not be parsed." };
  }
}

function compareCheck(id: string, label: string, balance: string | null, required: string | null, pass: string, fail: string, missing: string): PreflightCheck {
  if (balance == null || required == null) return { id, label, state: "unavailable", detail: missing };
  try {
    const enough = BigInt(balance) >= BigInt(required);
    return { id, label, state: enough ? "pass" : "fail", detail: enough ? pass : fail };
  } catch {
    return { id, label, state: "unavailable", detail: missing };
  }
}

function chainCheck(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.chainId == null) {
    return { id: "chain", label: "Correct chain", state: "unavailable", detail: "Chain id was not read." };
  }
  if (snapshot.chainId !== snapshot.expectedChainId) {
    return { id: "chain", label: "Correct chain", state: "fail", detail: `Wrong network. Connected chain is ${snapshot.chainId}; PairFi expects ${snapshot.expectedChainId}.` };
  }
  return { id: "chain", label: "Correct chain", state: "pass", detail: `Chain ${snapshot.chainId} matches PairFi.` };
}

function simulation(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.simulationPrepared == null) {
    return { id: "simulation", label: "Transaction simulation", state: "unavailable", detail: "Transaction simulation could not be prepared." };
  }
  if (!snapshot.simulationPrepared) {
    return { id: "simulation", label: "Transaction simulation", state: "fail", detail: snapshot.simulationError ?? "Transaction simulation did not prepare." };
  }
  return { id: "simulation", label: "Transaction simulation", state: "pass", detail: "Unsigned launch simulation prepared. It was not submitted." };
}

function quotePreview(snapshot: ChainSnapshot): PreflightCheck {
  const label = "Quote and curve preview";
  if (snapshot.previewState == null || snapshot.previewState === "unread") {
    return { id: "quote-preview", label, state: "unavailable", detail: "Quote and curve preview was not read." };
  }
  if (snapshot.previewState === "failed") {
    return { id: "quote-preview", label, state: "fail", detail: "Quote and curve preview failed." };
  }
  if (snapshot.previewState === "stale") {
    return { id: "quote-preview", label, state: "fail", detail: "Quote preview is stale for the selected quote or seed." };
  }
  const quote = snapshot.previewQuote?.toLowerCase() ?? "";
  const expectedQuote = snapshot.quoteAsset.toLowerCase();
  const seedMatches = snapshot.chosenSeed == null || snapshot.previewSeed === snapshot.chosenSeed;
  if (!quote || quote !== expectedQuote || !seedMatches || snapshot.previewSeed == null || snapshot.secondaryGraduationTarget == null) {
    return { id: "quote-preview", label, state: "fail", detail: "Quote preview is stale for the selected quote or seed." };
  }
  return {
    id: "quote-preview",
    label,
    state: "pass",
    detail: `Quote and curve preview graduation target is ${snapshot.secondaryGraduationTarget} quote base units.`,
  };
}

function chosenSeed(snapshot: ChainSnapshot): PreflightCheck {
  const label = "Chosen seed";
  if (snapshot.chosenSeed == null || snapshot.chosenSeed === "") {
    return { id: "chosen-seed", label, state: "unavailable", detail: "Chosen seed amount was not read." };
  }
  if (snapshot.minSeed == null || snapshot.tokenBalance == null) {
    return { id: "chosen-seed", label, state: "unavailable", detail: "Chosen seed cannot be checked until the minimum seed and base balance are known." };
  }
  try {
    const chosen = BigInt(snapshot.chosenSeed);
    const minimum = BigInt(snapshot.minSeed);
    const balance = BigInt(snapshot.tokenBalance);
    if (chosen < minimum) {
      return { id: "chosen-seed", label, state: "fail", detail: "Chosen seed is below the on-chain minimum." };
    }
    if (balance < chosen) {
      return { id: "chosen-seed", label, state: "fail", detail: "Base token balance does not cover the chosen seed." };
    }
    return { id: "chosen-seed", label, state: "pass", detail: "Chosen seed meets the on-chain minimum and the base balance covers it." };
  } catch {
    return { id: "chosen-seed", label, state: "unavailable", detail: "Chosen seed could not be parsed." };
  }
}

function creatorSigns(snapshot: ChainSnapshot): PreflightCheck {
  if (snapshot.agentSignerRequested) {
    return { id: "creator-signs", label: "Creator signature", state: "fail", detail: "An agent signer was requested. Pair Builder cannot sign or hold an agent wallet." };
  }
  return { id: "creator-signs", label: "Creator signature", state: "pass", detail: "The creator wallet must sign. No agent wallet is used." };
}
