import { AVAILABILITY, DEPLOYER_ASSOCIATED, PAIRFI_INDEXED_CREATOR, SOURCE_TYPE } from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { inWindow, windowMs } from "../math";
import { walletLabel } from "../policy";
import { deployerTransfersInWindow } from "../phase2/intelligence";
import { coverageOf, windowIsCovered } from "../phase2/model";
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
      unavailableReason: "No deployer or DEXOMO-indexed creator address was identified.",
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

  const transferRows = deployerTransfersInWindow(bundle, address, windowId);
  const pools = new Set(
    [...(bundle.knownPoolAddresses ?? []), ...bundle.markets.map((market) => market.poolAddress).filter((value): value is string => Boolean(value))].map((value) =>
      value.toLowerCase(),
    ),
  );
  const transferEvidence = transferRows.map((row) =>
    evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: bundle.chainId,
      tokenAddress: bundle.tokenAddress,
      walletAddress: address,
      txHash: row.txHash,
      blockNumber: row.blockNumber,
      timestamp: row.timestamp,
      title: "Deployer-associated transfer",
      rawFact: `Transfer ${row.txHash} log ${row.logIndex} from ${row.from} to ${row.to} amount ${row.amount} block ${row.blockNumber}.`,
      structuredFact: {
        from: row.from,
        to: row.to,
        amount: row.amount,
        txHash: row.txHash,
        logIndex: row.logIndex,
        blockNumber: row.blockNumber,
        timestamp: row.timestamp,
        tokenAddress: bundle.tokenAddress,
      },
    }),
  );
  const poolTransfers = transferRows.filter((row) => pools.has(row.from) || pools.has(row.to));
  const covered = windowIsCovered(coverageOf(bundle), bundle.now, windowId);
  const movementIds = transferEvidence.map((row) => row.id);
  const claims = [
    linkClaim(`Observed ${roleLabel} ${walletLabel(address)}. This is not assumed to be the current project team.`, [ev.id]),
    linkClaim(
      activity.length
        ? `Observed ${activity.length} indexed swap(s) involving that address in the ${windowId} window (${buys} buy-side, ${sells} sell-side).`
        : `No evidence was found for indexed swap activity by that address in the ${windowId} window.`,
      [latestEv.id],
    ),
    linkClaim(
      sells > 0
        ? `Observed ${sells} sell-side swap(s) by the ${roleLabel} in the ${windowId} window.`
        : `No evidence was found for sell-side swaps by the ${roleLabel} in the ${windowId} window.`,
      [latestEv.id],
    ),
  ];
  if (!covered) {
    claims.push(linkClaim("Data is unavailable for a complete transfer history of this address.", [ev.id]));
  } else if (transferRows.length === 0) {
    claims.push(linkClaim(`No evidence was found for token transfers involving the ${roleLabel} in the ${windowId} window.`, [ev.id]));
  } else {
    const latestTransfer = transferRows.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]!;
    claims.push(
      linkClaim(
        `Observed ${transferRows.length} token transfer(s) involving the ${roleLabel} in the ${windowId} window. Latest tx ${latestTransfer.txHash}.`,
        movementIds,
      ),
    );
  }
  if (covered && pools.size > 0) {
    claims.push(
      linkClaim(
        poolTransfers.length
          ? `Observed ${poolTransfers.length} transfer(s) between the ${roleLabel} and a known indexed pool.`
          : `No evidence was found for transfers between the ${roleLabel} and a known indexed pool in the ${windowId} window.`,
        poolTransfers.length ? movementIds : [ev.id],
      ),
    );
  }

  const latestTransferAt = transferRows.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]?.timestamp ?? null;
  const latestActivityAt = [latest?.timestamp ?? null, latestTransferAt].filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;

  return {
    availability: AVAILABILITY.AVAILABLE,
    address,
    label: walletLabel(address),
    relationship,
    latestActivityAt,
    observedSells: sells,
    observedBuys: buys,
    observedSwaps: activity.length,
    tokenMovements: covered ? AVAILABILITY.AVAILABLE : AVAILABILITY.NOT_AVAILABLE,
    liquidityInteractions: covered && pools.size > 0 ? AVAILABILITY.AVAILABLE : AVAILABILITY.NOT_AVAILABLE,
    evidenceIds: [ev.id, latestEv.id, ...movementIds],
    claims,
  };
}
