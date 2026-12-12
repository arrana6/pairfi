/**
 * Chain-head publication writes a different database from the discovery fence.
 * This process cannot lock both databases in one transaction.
 * The native checkpoint row has no publication version column.
 * The writer therefore keeps publication disabled.
 * The planner below is the rule a future native column would have to enforce.
 */

export const DISCOVERY_HEAD_PUBLICATION_ENABLED = false;

export type HeadProjection = {
  safeHead: bigint;
  rawHead: bigint;
  publicationEpoch: bigint;
  version: bigint;
};

export type HeadRejectReason =
  | "disabled"
  | "foreign-chain"
  | "no-fence"
  | "raw-behind-safe"
  | "stale-epoch"
  | "out-of-order";

export type HeadPlan =
  | { action: "insert" | "advance" | "retry"; projection: HeadProjection }
  | { action: "reject"; reason: HeadRejectReason };

export function planHeadPublication(input: {
  enabled: boolean;
  chainId: number;
  fenceEpoch: bigint | null;
  safeHead: bigint;
  rawHead: bigint;
  current: HeadProjection | null;
}): HeadPlan {
  if (!input.enabled) return { action: "reject", reason: "disabled" };
  if (input.chainId !== 4663) return { action: "reject", reason: "foreign-chain" };
  if (input.fenceEpoch == null || input.fenceEpoch <= 0n) return { action: "reject", reason: "no-fence" };
  if (input.rawHead < input.safeHead) return { action: "reject", reason: "raw-behind-safe" };
  if (input.current == null) {
    return {
      action: "insert",
      projection: {
        safeHead: input.safeHead,
        rawHead: input.rawHead,
        publicationEpoch: input.fenceEpoch,
        version: 1n,
      },
    };
  }
  const current = input.current;
  if (input.fenceEpoch < current.publicationEpoch) return { action: "reject", reason: "stale-epoch" };
  if (input.safeHead < current.safeHead) return { action: "reject", reason: "out-of-order" };
  if (input.safeHead === current.safeHead && input.rawHead < current.rawHead) return { action: "reject", reason: "out-of-order" };
  if (
    input.safeHead === current.safeHead &&
    input.rawHead === current.rawHead &&
    input.fenceEpoch === current.publicationEpoch
  ) {
    return { action: "retry", projection: current };
  }
  return {
    action: "advance",
    projection: {
      safeHead: input.safeHead,
      rawHead: input.rawHead,
      publicationEpoch: input.fenceEpoch,
      version: current.version + 1n,
    },
  };
}
