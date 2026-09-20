import { AVAILABILITY, DEPLOYER_ASSOCIATED, PAIRFI_INDEXED_CREATOR, SOURCE_TYPE } from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { inWindow, windowMs } from "../math";
import { walletLabel } from "../policy";
import type { DeveloperActivity, DyorBundle } from "../types";
import type { IntelWindowId } from "../constants";

export function buildDeveloperActivity(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  windowId: IntelWindowId,
  explorerCreator?: { address: string; url?: string | null } | null,
): DeveloperActivity {
  const pairFiCreator = bundle.pairFiToken?.creator ?? null;
  const rawCreator = pairFiCreator ?? (explorerCreator?.address ? explorerCreator.address : null);
  const address = rawCreator ? rawCreator.toLowerCase() : null;
  if (!address) {
    return {
      availability: AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: "No deployer or PairFi-indexed creator address was identified.",
      address: null,
      label: null,
      relationship: null,
      latestActivityAt: null,
      observedSells: 0,
      observedBuys: 0,
      observedSwaps: 0,
      tokenMovements: AVAILABILITY.NOT_AVAILABLE,
      liquidityInteractions: AVAILABILITY.NOT_AVAILABLE,
      evidenceIds: [],
      claims: [],
    };
  }

  const relationship = pairFiCreator ? "pairfi_indexed_creator" : "deployer_associated";
  const roleLabel = pairFiCreator ? PAIRFI_INDEXED_CREATOR : DEPLOYER_ASSOCIATED;
  const ev = evidence.indexFact({
    sourceType: pairFiCreator ? SOURCE_TYPE.PAIRFI_INDEX : SOURCE_TYPE.BLOCKSCOUT,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    walletAddress: address,
    url: explorerCreator?.url ?? null,
    title: roleLabel,
    rawFact: `${roleLabel} ${walletLabel(address)}. This is not assumed to be the current project team.`,
    structuredFact: { address, relationship },
  });

  const ms = windowMs(windowId);
  const activity = bundle.swaps.filter((s) => {
    const involved = s.trader?.toLowerCase() === address || s.sender?.toLowerCase() === address;
    return involved && inWindow(s.timestamp, bundle.now, ms);
  });
  const sells = activity.filter((s) => s.side === "SELL").length;
  const buys = activity.filter((s) => s.side === "BUY").length;
  const latest = activity.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0] ?? null;
  let latestEv = ev;
  if (latest) {
    latestEv = evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: bundle.chainId,
      tokenAddress: bundle.tokenAddress,
      walletAddress: address,
      txHash: latest.txHash,
      blockNumber: latest.blockNumber,
      timestamp: latest.timestamp,
      marketKey: latest.marketKey,
      title: "Deployer-associated swap",
      rawFact: `Observed indexed swap ${latest.txHash} involving ${walletLabel(address)} side=${latest.side}.`,
      structuredFact: { txHash: latest.txHash, side: latest.side },
    });
  }

  const claims = [
    linkClaim(`Observed ${roleLabel} ${walletLabel(address)}.`, [ev.id]),
    linkClaim(
      activity.length
        ? `Observed ${activity.length} indexed swap(s) involving that address in the ${windowId} window (${buys} buy-side, ${sells} sell-side).`
        : `No evidence was found for indexed swap activity by that address in the ${windowId} window.`,
      [latestEv.id],
    ),
    linkClaim("Data is unavailable for a complete transfer history of this address.", [ev.id]),
  ];

  return {
    availability: AVAILABILITY.AVAILABLE,
    address,
    label: walletLabel(address),
    relationship,
    latestActivityAt: latest?.timestamp ?? null,
    observedSells: sells,
    observedBuys: buys,
    observedSwaps: activity.length,
    tokenMovements: AVAILABILITY.NOT_AVAILABLE,
    liquidityInteractions: AVAILABILITY.NOT_AVAILABLE,
    evidenceIds: [ev.id, latestEv.id],
    claims,
  };
}
