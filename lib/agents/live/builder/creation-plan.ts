import { isAddress } from "viem";
import { evaluatePreflight, type ChainSnapshot, type PreflightReport } from "@/lib/agents/live/builder/preflight";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export type CreationContracts = {
  factory: string | null;
  pairRegistry: string | null;
  assetRegistry: string | null;
  tokenFactory: string | null;
  oracleAdapter: string | null;
  baseToken: string | null;
  quoteAsset: string | null;
};

export type CreationCall =
  | { kind: "approve-base"; amount: string }
  | { kind: "approve-quote"; amount: string }
  | { kind: "launch"; baseToken: string; quoteAsset: string; seedAmount: string; activationFee: string };

export type CreationApproval = "withheld" | "required" | "sufficient";

export type SecondaryCreationPlan = {
  report: PreflightReport;
  canCreate: boolean;
  approval: CreationApproval;
  calls: CreationCall[];
  chainSwitch: { targetChainId: number; guidance: string } | null;
};

/**
 * Secondary-pair creation uses evaluatePreflight as the only eligibility model.
 * An unresolved activation fee is never treated as zero, and allowance approvals
 * are emitted only after that model says the launch itself is ready.
 */
export function planSecondaryPairCreation(input: {
  snapshot: ChainSnapshot;
  contracts: CreationContracts;
  baseAllowance: string | null;
  feeAllowance: string | null;
}): SecondaryCreationPlan {
  const snapshot: ChainSnapshot = {
    ...input.snapshot,
    contractsReady: contractState(input.snapshot, input.contracts),
    previewState: input.snapshot.previewState === undefined ? "unread" : input.snapshot.previewState,
    chosenSeed: input.snapshot.chosenSeed === undefined ? null : input.snapshot.chosenSeed,
  };
  const report = evaluatePreflight(snapshot);
  const chainSwitch = chainAction(snapshot);
  if (!report.eligible) {
    return { report, canCreate: false, approval: "withheld", calls: [], chainSwitch };
  }

  const fee = knownAmount(snapshot.activationFee);
  const seed = knownAmount(snapshot.chosenSeed);
  const baseAllowance = knownAmount(input.baseAllowance);
  if (fee == null || seed == null || baseAllowance == null || snapshot.activationFee == null || snapshot.chosenSeed == null) {
    return { report, canCreate: false, approval: "withheld", calls: [], chainSwitch };
  }

  const launch: CreationCall = {
    kind: "launch",
    baseToken: snapshot.baseToken,
    quoteAsset: snapshot.quoteAsset,
    seedAmount: snapshot.chosenSeed,
    activationFee: snapshot.activationFee,
  };
  const needsBase = baseAllowance < seed;
  if (fee === 0n) {
    if (!needsBase) return { report, canCreate: true, approval: "sufficient", calls: [launch], chainSwitch };
    return {
      report,
      canCreate: true,
      approval: "required",
      calls: [{ kind: "approve-base", amount: snapshot.chosenSeed }, launch],
      chainSwitch,
    };
  }

  const feeAllowance = knownAmount(input.feeAllowance);
  if (feeAllowance == null) {
    return { report, canCreate: false, approval: "withheld", calls: [], chainSwitch };
  }
  const needsFee = feeAllowance < fee;
  if (!needsBase && !needsFee) {
    return { report, canCreate: true, approval: "sufficient", calls: [launch], chainSwitch };
  }
  const calls: CreationCall[] = [];
  if (needsBase) calls.push({ kind: "approve-base", amount: snapshot.chosenSeed });
  if (needsFee) calls.push({ kind: "approve-quote", amount: snapshot.activationFee });
  calls.push(launch);
  return { report, canCreate: true, approval: "required", calls, chainSwitch };
}

function contractState(snapshot: ChainSnapshot, contracts: CreationContracts): boolean | null {
  const required = [
    contracts.factory,
    contracts.pairRegistry,
    contracts.assetRegistry,
    contracts.tokenFactory,
    contracts.oracleAdapter,
    contracts.baseToken,
    contracts.quoteAsset,
  ];
  if (required.some((value) => value == null || value.trim() === "")) return null;
  const configured = required.every((value) => isAddress(value as string) && (value as string).toLowerCase() !== ZERO_ADDRESS);
  if (!configured) return false;
  if ((contracts.baseToken as string).toLowerCase() !== snapshot.baseToken.toLowerCase()) return false;
  if ((contracts.quoteAsset as string).toLowerCase() !== snapshot.quoteAsset.toLowerCase()) return false;
  return true;
}

function knownAmount(value: string | null | undefined): bigint | null {
  if (value == null || value.trim() === "") return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function chainAction(snapshot: ChainSnapshot): SecondaryCreationPlan["chainSwitch"] {
  if (snapshot.caller == null) return null;
  if (snapshot.chainId == null || snapshot.chainId !== snapshot.expectedChainId) {
    const current = snapshot.chainId == null ? "unread" : String(snapshot.chainId);
    return {
      targetChainId: snapshot.expectedChainId,
      guidance: `This wallet is on chain ${current}. Switch it to chain ${snapshot.expectedChainId} before creating a secondary pair.`,
    };
  }
  return null;
}
