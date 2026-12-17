/**
 * The first historical event window needs a reviewed block hash.
 * V2_FACTORY_START records the factory creation transaction, not that block hash.
 * This module does not read RPC and does not invent the hash.
 */
import { V2_FACTORY_START } from "./start-blocks";

export const V2_HISTORICAL_ANCHOR_MISSING =
  "Verified block hash for chain 4663 block 8928 (Uniswap V2 factory). The repository records creation transaction 0x2fc08b6c72d5f2120cec9f3be8ed0b45c210d51adbc87f33b2135886681edaf7 and does not record a block hash.";

export type HistoricalCanonicalAnchor = {
  blockNumber: bigint;
  blockHash: `0x${string}` | null;
};

/** Fail closed until a reviewed hash is written here. Do not fill this from a live RPC response. */
export const V2_HISTORICAL_CANONICAL_ANCHOR: HistoricalCanonicalAnchor = {
  blockNumber: V2_FACTORY_START.startBlock,
  blockHash: null,
};

export function assertFirstWindowAnchor(input: {
  from: bigint;
  headers: readonly { number: bigint; hash: string }[];
  anchor?: HistoricalCanonicalAnchor;
}): { ok: true } | { ok: false; reason: "missing-canonical-anchor" | "canonical-hash-mismatch"; missing: string } {
  const anchor = input.anchor ?? V2_HISTORICAL_CANONICAL_ANCHOR;
  if (!anchor.blockHash) {
    return { ok: false, reason: "missing-canonical-anchor", missing: V2_HISTORICAL_ANCHOR_MISSING };
  }
  if (input.from !== anchor.blockNumber) {
    return {
      ok: false,
      reason: "missing-canonical-anchor",
      missing: `First historical window starts at block ${input.from.toString()}. The reviewed anchor is block ${anchor.blockNumber.toString()} only.`,
    };
  }
  const header = input.headers.find((row) => row.number === anchor.blockNumber);
  if (!header || header.hash.toLowerCase() !== anchor.blockHash.toLowerCase()) {
    return {
      ok: false,
      reason: "canonical-hash-mismatch",
      missing: `Block ${anchor.blockNumber.toString()} hash does not match the reviewed anchor.`,
    };
  }
  return { ok: true };
}
