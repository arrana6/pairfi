import type { HolderTrend, ObservationHolderSnapshot } from "@/lib/agents/observations/types";
import { censusFromTransfers } from "@/lib/intel/phase2/holders";
import { humanAmount } from "@/lib/intel/phase2/model";
import type { TokenTransferFact } from "@/lib/intel/types";

const UNAVAILABLE = "Concentration is unavailable because the holder snapshot is incomplete or supply is not reliable.";

export function holderSnapshotFromTransfers(input: {
  chainId: number;
  tokenAddress: string;
  transfers: TokenTransferFact[];
  capturedAt: string;
  decimals: number | null;
  totalSupplyRaw?: string | null;
}): ObservationHolderSnapshot {
  const totalSupplyHuman = input.totalSupplyRaw && input.decimals != null ? humanAmount(input.totalSupplyRaw, input.decimals) : null;
  const census =
    input.decimals == null
      ? null
      : censusFromTransfers({
          transfers: input.transfers,
          decimals: input.decimals,
          totalSupplyHuman,
        });
  const complete = Boolean(census?.complete && census.holderCount != null);
  return {
    chainId: input.chainId,
    tokenAddress: input.tokenAddress.toLowerCase(),
    capturedAt: input.capturedAt,
    holderCount: complete ? census!.holderCount : null,
    top10Concentration: complete ? census!.top10ShareOfSupply : null,
    top20Concentration: complete ? census!.top20ShareOfSupply : null,
    completeness: complete ? "complete" : "partial",
  };
}

/** Holder count and growth come from stored snapshots. Missing concentration stays unavailable. */
export function holderTrend(input: {
  chainId: number;
  token: string;
  snapshots: ObservationHolderSnapshot[];
}): HolderTrend {
  const token = input.token.toLowerCase();
  const rows = input.snapshots
    .filter((row) => row.chainId === input.chainId && row.tokenAddress.toLowerCase() === token)
    .slice()
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const latest = rows.at(-1) ?? null;
  if (!latest) {
    return {
      chainId: input.chainId,
      token,
      holderCount: null,
      growth: null,
      growthPercent: null,
      snapshotTime: null,
      concentration: { available: false, top10: null, top20: null, reason: "No holder snapshot is stored." },
    };
  }
  const previous = [...rows].reverse().find((row) => row.capturedAt !== latest.capturedAt && row.holderCount != null) ?? null;
  const growth = latest.holderCount != null && previous?.holderCount != null ? latest.holderCount - previous.holderCount : null;
  const growthPercent =
    latest.holderCount != null && previous?.holderCount != null && previous.holderCount > 0
      ? ((latest.holderCount - previous.holderCount) / previous.holderCount) * 100
      : null;
  const concentrationReady = latest.completeness === "complete" && latest.top10Concentration != null;
  return {
    chainId: input.chainId,
    token,
    holderCount: latest.holderCount,
    growth,
    growthPercent,
    snapshotTime: latest.capturedAt,
    concentration: concentrationReady
      ? { available: true, top10: latest.top10Concentration, top20: latest.top20Concentration, reason: null }
      : { available: false, top10: null, top20: null, reason: UNAVAILABLE },
  };
}
