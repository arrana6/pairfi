/**
 * Pair creation is strategy-specific.
 * Generic callers must not assume every pair has a bonding curve, a PairFi creator, or graduation.
 * V1 only prepares PairFiSecondaryPairStrategy for the deployed launchSecondaryPair() call.
 */

/** The only creation method V1 prepares. Other modules refer to it through this constant. */
export const SECONDARY_PAIR_METHOD = "launchSecondaryPair" as const;

export type CreationKind = "pairfi-secondary" | "external" | "routed";

export type PreparedCreation = {
  strategyId: CreationKind;
  method: "launchSecondaryPair" | null;
  signer: "creator-wallet";
  agentWallet: null;
  autoSubmit: false;
  calldataReady: boolean;
  args: { baseToken: string; quoteAsset: string; seedAmount: string } | null;
  assumesBondingCurve: boolean;
  assumesPairFiCreator: boolean;
  assumesGraduation: boolean;
  assumesNativeForever: boolean;
};

export interface PairCreationStrategy {
  id: CreationKind;
  prepare(input: { baseToken: string; quoteAsset: string; seedAmount: string | null; eligible: boolean }): PreparedCreation;
}

export const pairFiSecondaryPairStrategy: PairCreationStrategy = {
  id: "pairfi-secondary",
  prepare(input) {
    const ready = input.eligible && input.seedAmount != null;
    return {
      strategyId: "pairfi-secondary",
      method: "launchSecondaryPair",
      signer: "creator-wallet",
      agentWallet: null,
      autoSubmit: false,
      calldataReady: ready,
      args: ready ? { baseToken: input.baseToken, quoteAsset: input.quoteAsset, seedAmount: input.seedAmount as string } : null,
      assumesBondingCurve: true,
      assumesPairFiCreator: true,
      assumesGraduation: true,
      assumesNativeForever: false,
    };
  },
};

export function strategyFor(kind: CreationKind): PairCreationStrategy {
  if (kind === "pairfi-secondary") return pairFiSecondaryPairStrategy;
  return {
    id: kind,
    prepare() {
      return {
        strategyId: kind,
        method: null,
        signer: "creator-wallet",
        agentWallet: null,
        autoSubmit: false,
        calldataReady: false,
        args: null,
        assumesBondingCurve: false,
        assumesPairFiCreator: false,
        assumesGraduation: false,
        assumesNativeForever: false,
      };
    },
  };
}
