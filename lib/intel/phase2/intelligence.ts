import {
  AVAILABILITY,
  CHANGE_WINDOWS,
  SOURCE_TYPE,
  TOP_WALLET_LIMIT,
  type ChangeWindowId,
  type IntelWindowId,
} from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { cmpSigned, deltaValue, inRange, pctChange, subPlainStr, sumPlain, windowMs } from "../math";
import { walletLabel } from "../policy";
import type {
  ChangeMetric,
  DyorBundle,
  FlowClassification,
  FlowClassifications,
  HolderIntelligence,
  SupplyFlowIntelligence,
  SupplyMovement,
  TokenTransferFact,
  TransferActivity,
  WalletActivity,
  WalletTokenFlow,
} from "../types";
import {
  censusFromStored,
  censusFromTransfers,
  largePositionThreshold,
  snapshotPair,
  walletsAtLeast,
  type HolderPosition,
} from "./holders";
import {
  ZERO_ADDRESS,
  coverageOf,
  historyIsComplete,
  humanAmount,
  isLarge,
  largeThreshold,
  percentLabel,
  replayLedgers,
  shareRatio,
  sortTransfers,
  transfersInWindow,
  windowIsCovered,
} from "./model";

export type Phase2ChangeMetrics = {
  holderCountChange?: ChangeMetric;
  top10ConcentrationChange?: ChangeMetric;
  largeWalletEntries?: ChangeMetric;
  largeWalletExits?: ChangeMetric;
  significantTransferCount?: ChangeMetric;
  supplyFlowNetChange?: ChangeMetric;
  deployerTransferCounts?: { current: number; previous: number; evidenceIds: string[] };
};

function knownPools(bundle: DyorBundle): Set<string> {
  const pools = new Set<string>();
  for (const address of bundle.knownPoolAddresses ?? []) pools.add(address.toLowerCase());
  for (const market of bundle.markets) {
    if (market.poolAddress) pools.add(market.poolAddress.toLowerCase());
  }
  return pools;
}

function totalSupplyHuman(bundle: DyorBundle): string | null {
  const raw = bundle.asset?.totalSupply ?? bundle.pairFiToken?.totalSupply ?? null;
  return humanAmount(raw ?? "", bundle.asset?.decimals ?? null);
}

function flowFromParts(input: {
  wallet: string;
  received: string;
  sent: string;
  net: string;
  balance: string | null;
  first: string | null;
  latest: string | null;
  inbound: number;
  outbound: number;
  evidenceIds: string[];
}): WalletTokenFlow {
  return {
    wallet: input.wallet,
    label: walletLabel(input.wallet),
    received: input.received,
    sent: input.sent,
    netFlow: input.net,
    observableBalance: input.balance,
    firstObservedAt: input.first,
    latestObservedAt: input.latest,
    inboundCount: input.inbound,
    outboundCount: input.outbound,
    evidenceIds: input.evidenceIds,
  };
}

function indexTransfer(
  evidence: EvidenceBag,
  bundle: DyorBundle,
  row: TokenTransferFact,
  title: string,
): string {
  return evidence.indexFact({
    sourceType: SOURCE_TYPE.PAIRFI_INDEX,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    walletAddress: row.to === ZERO_ADDRESS ? row.from : row.to,
    txHash: row.txHash,
    blockNumber: row.blockNumber,
    timestamp: row.timestamp,
    title,
    rawFact: `Transfer ${row.txHash} log ${row.logIndex} from ${row.from} to ${row.to} amount ${row.amount} block ${row.blockNumber}.`,
    structuredFact: {
      chainId: row.chainId,
      tokenAddress: row.tokenAddress,
      from: row.from,
      to: row.to,
      amount: row.amount,
      txHash: row.txHash,
      logIndex: row.logIndex,
      blockNumber: row.blockNumber,
      timestamp: row.timestamp,
    },
  }).id;
}

export function buildPhase2Intelligence(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  windowId: IntelWindowId,
  walletActivity: WalletActivity,
): {
  transferActivity: TransferActivity;
  holderIntelligence: HolderIntelligence;
  flowClassifications: FlowClassifications;
  supplyFlow: SupplyFlowIntelligence;
  changesByWindow: Partial<Record<ChangeWindowId, Phase2ChangeMetrics>>;
} {
  const coverage = coverageOf(bundle);
  const transfers = sortTransfers(bundle.transfers ?? []);
  const decimals = bundle.asset?.decimals ?? null;
  const supplyHuman = totalSupplyHuman(bundle);
  const pools = knownPools(bundle);

  const holderIntelligence = buildHolders(bundle, evidence, transfers, decimals, supplyHuman, windowId);
  const transferActivity = buildTransferActivity(bundle, evidence, transfers, coverage, decimals, windowId);
  const flowClassifications = buildClassifications(
    bundle,
    evidence,
    transfers,
    coverage,
    decimals,
    supplyHuman,
    pools,
    windowId,
    walletActivity,
  );
  const supplyFlow = buildSupplyFlow(
    bundle,
    evidence,
    transfers,
    coverage,
    decimals,
    supplyHuman,
    pools,
    windowId,
    holderIntelligence,
  );
  const changesByWindow: Partial<Record<ChangeWindowId, Phase2ChangeMetrics>> = {};
  for (const window of CHANGE_WINDOWS) {
    changesByWindow[window] = buildPhase2Changes(bundle, evidence, transfers, coverage, decimals, supplyHuman, pools, window);
  }

  return { transferActivity, holderIntelligence, flowClassifications, supplyFlow, changesByWindow };
}

function buildHolders(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  transfers: TokenTransferFact[],
  decimals: number | null,
  supplyHuman: string | null,
  windowId: IntelWindowId,
): HolderIntelligence {
  const coverage = coverageOf(bundle);
  const empty = unavailableHolders("Indexed holder balances are not available for this token.");
  if (coverage.completeness !== "complete") return empty;

  const census = historyIsComplete(coverage)
    ? censusFromTransfers({ transfers, decimals, totalSupplyHuman: supplyHuman })
    : coverage.mode === "indexed_balances"
      ? censusFromStored({
          balances: bundle.storedBalances ?? [],
          decimals,
          totalSupplyHuman: supplyHuman,
          reportedHolderCount: holderCountFromStored(bundle),
        })
      : censusFromTransfers({ transfers: [], decimals, totalSupplyHuman: null });

  if (!census.complete || census.holderCount == null) return empty;

  const top = census.positions.slice(0, TOP_WALLET_LIMIT);
  const topRows = top.map((row) => {
    const id = evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: bundle.chainId,
      tokenAddress: bundle.tokenAddress,
      walletAddress: row.wallet,
      txHash: row.latestTxHash,
      blockNumber: row.latestBlock,
      timestamp: row.latestObservedAt,
      title: "Indexed holder balance",
      rawFact: `${walletLabel(row.wallet)} balance ${row.balanceHuman} latest tx ${row.latestTxHash} block ${row.latestBlock}.`,
      structuredFact: {
        wallet: row.wallet,
        balance: row.balanceRaw,
        balanceHuman: row.balanceHuman,
        txHashes: row.txHashes,
        tokenAddress: bundle.tokenAddress,
      },
    }).id;
    return {
      wallet: row.wallet,
      label: walletLabel(row.wallet),
      balance: row.balanceRaw,
      balanceHuman: row.balanceHuman,
      shareOfObservable: shareRatio(row.balanceHuman, census.observableSum),
      shareOfTotalSupply: shareRatio(row.balanceHuman, supplyHuman),
      evidenceIds: [id],
    };
  });

  const summary = evidence.indexFact({
    sourceType: SOURCE_TYPE.PAIRFI_INDEX,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    timestamp: bundle.now.toISOString(),
    blockNumber: census.positions[0]?.latestBlock,
    txHash: census.positions[0]?.latestTxHash,
    title: "Holder census",
    rawFact: `Indexed holder count ${census.holderCount}. Top-10 share of total supply ${census.top10ShareOfSupply ?? "not_available"}.`,
    structuredFact: {
      holderCount: census.holderCount,
      top10ShareOfSupply: census.top10ShareOfSupply,
      top20ShareOfSupply: census.top20ShareOfSupply,
      tokenAddress: bundle.tokenAddress,
    },
  });

  const threshold = largePositionThreshold(census.positions, supplyHuman);
  const previous = historyIsComplete(coverage)
    ? censusFromTransfers({
        transfers,
        decimals,
        totalSupplyHuman: supplyHuman,
        before: new Date(bundle.now.getTime() - windowMs(windowId)),
      })
    : null;
  const nowLarge = walletsAtLeast(census.positions, threshold);
  const thenLarge = previous?.complete ? walletsAtLeast(previous.positions, threshold) : new Set<string>();
  const positionByWallet = new Map(census.positions.map((row) => [row.wallet, row]));
  const newLarge = [...nowLarge].filter((wallet) => !thenLarge.has(wallet) && !knownPools(bundle).has(wallet));
  const exiting = [...thenLarge].filter((wallet) => !nowLarge.has(wallet) && !knownPools(bundle).has(wallet));
  const canCompare = Boolean(previous?.complete && threshold);

  const newFlows = canCompare ? newLarge.map((wallet) => positionFlow(evidence, bundle, positionByWallet.get(wallet), wallet)) : [];
  const exitFlows = canCompare
    ? exiting.map((wallet) => positionFlow(evidence, bundle, previous?.positions.find((row) => row.wallet === wallet) ?? positionByWallet.get(wallet), wallet))
    : [];

  const claims = [
    linkClaim(`Observed ${census.holderCount} wallet(s) with a positive indexed balance.`, [summary.id]),
  ];
  if (census.top10ShareOfSupply) {
    const pct = percentLabel(census.top10ShareOfSupply);
    claims.push(
      linkClaim(
        `Observed top-10 holder share of indexed total supply is ${census.top10ShareOfSupply}${pct ? ` (${pct}%)` : ""}.`,
        [summary.id],
      ),
    );
  } else {
    claims.push(linkClaim("Top-holder share of total supply is not_available.", [summary.id]));
  }
  if (census.top20ShareOfSupply) {
    claims.push(linkClaim(`Observed top-20 holder share of indexed total supply is ${census.top20ShareOfSupply}.`, [summary.id]));
  }
  if (!canCompare) {
    claims.push(linkClaim("Holder concentration change is not_available for this window.", [summary.id]));
  }

  return {
    availability: AVAILABILITY.AVAILABLE,
    holderCount: census.holderCount,
    topHolders: topRows,
    top10Concentration: census.top10ShareOfSupply,
    top20Concentration: census.top20ShareOfSupply,
    top10ObservableShare: census.top10ShareOfObservable,
    top20ObservableShare: census.top20ShareOfObservable,
    concentrationChange: canCompare ? AVAILABILITY.AVAILABLE : AVAILABILITY.NOT_AVAILABLE,
    newLargeHolders: newFlows,
    exitingLargePositions: exitFlows,
    evidenceIds: [summary.id, ...topRows.flatMap((row) => row.evidenceIds)],
    claims,
  };
}

function holderCountFromStored(bundle: DyorBundle): number | null {
  const balances = bundle.storedBalances;
  if (!balances || balances.some((row) => !row.derivable)) return null;
  return balances.filter((row) => cmpSigned(row.balance, "0") > 0).length;
}

function positionFlow(
  evidence: EvidenceBag,
  bundle: DyorBundle,
  position: HolderPosition | undefined,
  wallet: string,
): WalletTokenFlow {
  const id = evidence.indexFact({
    sourceType: SOURCE_TYPE.PAIRFI_INDEX,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    walletAddress: wallet,
    txHash: position?.latestTxHash,
    blockNumber: position?.latestBlock,
    timestamp: position?.latestObservedAt,
    title: "Large holder change",
    rawFact: `${walletLabel(wallet)} latest observed tx ${position?.latestTxHash ?? "not_available"} block ${position?.latestBlock ?? "not_available"}.`,
    structuredFact: {
      wallet,
      txHashes: position?.txHashes ?? [],
      tokenAddress: bundle.tokenAddress,
    },
  }).id;
  return flowFromParts({
    wallet,
    received: "0",
    sent: "0",
    net: position?.balanceHuman ?? "0",
    balance: position?.balanceHuman ?? null,
    first: position?.firstObservedAt ?? null,
    latest: position?.latestObservedAt ?? null,
    inbound: 0,
    outbound: 0,
    evidenceIds: [id],
  });
}

function unavailableHolders(reason: string): HolderIntelligence {
  return {
    availability: AVAILABILITY.NOT_AVAILABLE,
    unavailableReason: reason,
    holderCount: null,
    topHolders: [],
    top10Concentration: null,
    top20Concentration: null,
    top10ObservableShare: null,
    top20ObservableShare: null,
    concentrationChange: AVAILABILITY.NOT_AVAILABLE,
    newLargeHolders: [],
    exitingLargePositions: [],
    evidenceIds: [],
    claims: [],
  };
}

function buildTransferActivity(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  transfers: TokenTransferFact[],
  coverage: ReturnType<typeof coverageOf>,
  decimals: number | null,
  windowId: IntelWindowId,
): TransferActivity {
  if (!windowIsCovered(coverage, bundle.now, windowId) || decimals == null) {
    return {
      availability: AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: "Indexed transfers do not cover this window.",
      window: windowId,
      wallets: [],
      evidenceIds: [],
      claims: [],
    };
  }
  const windowRows = transfersInWindow(transfers, bundle.now, windowId);
  const full = historyIsComplete(coverage) ? replayLedgers(transfers) : replayLedgers(windowRows);
  const grouped = new Map<string, TokenTransferFact[]>();
  for (const row of windowRows) {
    for (const wallet of [row.from, row.to]) {
      if (wallet === ZERO_ADDRESS) continue;
      const list = grouped.get(wallet) ?? [];
      list.push(row);
      grouped.set(wallet, list);
    }
  }
  const wallets: WalletTokenFlow[] = [];
  for (const [wallet, rows] of grouped) {
    const receivedRaw = sumPlain(rows.filter((row) => row.to === wallet).map((row) => row.amount));
    const sentRaw = sumPlain(rows.filter((row) => row.from === wallet).map((row) => row.amount));
    const received = humanAmount(receivedRaw, decimals);
    const sent = humanAmount(sentRaw, decimals);
    if (!received || !sent) continue;
    const ledger = full.get(wallet);
    const balance = ledger?.derivable ? humanAmount(ledger.balance, decimals) : null;
    const latest = rows.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]!;
    const id = indexTransfer(evidence, bundle, latest, "Wallet token flow");
    evidence.byId(id)!.walletAddress = wallet;
    wallets.push(
      flowFromParts({
        wallet,
        received,
        sent,
        net: subPlainStr(received, sent),
        balance,
        first: ledger?.firstObservedAt ?? rows[0]?.timestamp ?? null,
        latest: ledger?.latestObservedAt ?? latest.timestamp,
        inbound: rows.filter((row) => row.to === wallet).length,
        outbound: rows.filter((row) => row.from === wallet).length,
        evidenceIds: [id],
      }),
    );
  }
  wallets.sort((a, b) => cmpSigned(absNet(b.netFlow), absNet(a.netFlow)));
  const shown = wallets.slice(0, TOP_WALLET_LIMIT);
  const ids = shown.flatMap((row) => row.evidenceIds);
  return {
    availability: wallets.length ? AVAILABILITY.AVAILABLE : AVAILABILITY.NOT_AVAILABLE,
    unavailableReason: wallets.length ? undefined : "No indexed transfers were found in this window.",
    window: windowId,
    wallets: shown,
    evidenceIds: ids,
    claims: ids.length
      ? [linkClaim(`Observed token received, sent, and net flow for ${wallets.length} wallet(s) in the ${windowId} window.`, ids)]
      : [],
  };
}

function absNet(value: string): string {
  return value.startsWith("-") ? value.slice(1) : value;
}

function buildClassifications(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  transfers: TokenTransferFact[],
  coverage: ReturnType<typeof coverageOf>,
  decimals: number | null,
  supplyHuman: string | null,
  pools: Set<string>,
  windowId: IntelWindowId,
  walletActivity: WalletActivity,
): FlowClassifications {
  const items: FlowClassification[] = [];
  for (const buyer of walletActivity.repeatedBuyers) {
    items.push({
      classification: "repeated_buying",
      wallet: buyer.wallet,
      label: buyer.label,
      netFlow: buyer.netBase,
      count: buyer.buyCount,
      evidenceIds: buyer.evidenceIds,
    });
  }
  for (const seller of walletActivity.repeatedSellers) {
    items.push({
      classification: "repeated_selling",
      wallet: seller.wallet,
      label: seller.label,
      netFlow: seller.netBase,
      count: seller.sellCount,
      evidenceIds: seller.evidenceIds,
    });
  }

  if (windowIsCovered(coverage, bundle.now, windowId) && decimals != null) {
    const flows = walletWindowNets(transfers, bundle.now, windowId, decimals, pools);
    const threshold = largeThreshold(flows.map((row) => absNet(row.net)), supplyHuman);
    for (const row of flows) {
      const latest = row.rows.slice().sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))[0]!;
      const id = indexTransfer(evidence, bundle, latest, "Wallet net flow");
      evidence.byId(id)!.walletAddress = row.wallet;
      const base = {
        wallet: row.wallet,
        label: walletLabel(row.wallet),
        netFlow: row.net,
        count: row.rows.length,
        evidenceIds: [id],
      };
      if (cmpSigned(row.net, "0") > 0) {
        items.push({ ...base, classification: "net_inflow" });
        if (isLarge(row.net, threshold)) items.push({ ...base, classification: "large_accumulation" });
      } else if (cmpSigned(row.net, "0") < 0) {
        items.push({ ...base, classification: "net_outflow" });
        if (isLarge(absNet(row.net), threshold)) items.push({ ...base, classification: "large_distribution" });
      }
    }
  }

  const claims = items.map((item) =>
    linkClaim(classificationText(item), item.evidenceIds),
  );
  return {
    availability: items.length ? AVAILABILITY.AVAILABLE : AVAILABILITY.NOT_AVAILABLE,
    unavailableReason: items.length ? undefined : "No evidence-backed flow classification was available for this window.",
    window: windowId,
    items,
    evidenceIds: items.flatMap((item) => item.evidenceIds),
    claims,
  };
}

function classificationText(item: FlowClassification): string {
  const who = item.label;
  switch (item.classification) {
    case "large_accumulation":
      return `Observed large accumulation by ${who} with net inflow ${item.netFlow}.`;
    case "large_distribution":
      return `Observed large distribution by ${who} with net outflow ${item.netFlow}.`;
    case "repeated_buying":
      return `Observed repeated buy-side swaps by ${who} (${item.count} indexed swaps).`;
    case "repeated_selling":
      return `Observed repeated sell-side swaps by ${who} (${item.count} indexed swaps).`;
    case "net_inflow":
      return `Observed net inflow for ${who} of ${item.netFlow}.`;
    case "net_outflow":
      return `Observed net outflow for ${who} of ${item.netFlow}.`;
  }
}

function walletWindowNets(
  transfers: TokenTransferFact[],
  now: Date,
  windowId: IntelWindowId,
  decimals: number,
  pools: Set<string>,
): Array<{ wallet: string; net: string; rows: TokenTransferFact[] }> {
  const windowRows = transfersInWindow(transfers, now, windowId);
  const grouped = new Map<string, TokenTransferFact[]>();
  for (const row of windowRows) {
    for (const wallet of [row.from, row.to]) {
      if (wallet === ZERO_ADDRESS || pools.has(wallet)) continue;
      const list = grouped.get(wallet) ?? [];
      list.push(row);
      grouped.set(wallet, list);
    }
  }
  const out: Array<{ wallet: string; net: string; rows: TokenTransferFact[] }> = [];
  for (const [wallet, rows] of grouped) {
    const receivedRaw = sumPlain(rows.filter((row) => row.to === wallet).map((row) => row.amount));
    const sentRaw = sumPlain(rows.filter((row) => row.from === wallet).map((row) => row.amount));
    const received = humanAmount(receivedRaw, decimals);
    const sent = humanAmount(sentRaw, decimals);
    if (!received || !sent) continue;
    const net = subPlainStr(received, sent);
    if (cmpSigned(net, "0") === 0) continue;
    out.push({ wallet, net, rows });
  }
  return out;
}

function movement(
  evidence: EvidenceBag,
  bundle: DyorBundle,
  row: TokenTransferFact,
  direction: SupplyMovement["direction"],
  kind: SupplyMovement["kind"],
  wallet: string,
  counterparty: string,
  decimals: number,
): SupplyMovement | null {
  const amount = humanAmount(row.amount, decimals);
  if (!amount) return null;
  const id = indexTransfer(evidence, bundle, row, "Supply movement");
  return {
    direction,
    kind,
    wallet,
    label: wallet === ZERO_ADDRESS ? "zero address" : walletLabel(wallet),
    counterparty,
    amount,
    txHash: row.txHash,
    blockNumber: row.blockNumber,
    timestamp: row.timestamp,
    evidenceIds: [id],
  };
}

function buildSupplyFlow(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  transfers: TokenTransferFact[],
  coverage: ReturnType<typeof coverageOf>,
  decimals: number | null,
  supplyHuman: string | null,
  pools: Set<string>,
  windowId: IntelWindowId,
  holders: HolderIntelligence,
): SupplyFlowIntelligence {
  if (!windowIsCovered(coverage, bundle.now, windowId) || decimals == null) {
    return emptySupply(windowId, "Indexed transfers do not cover this window.");
  }
  const windowRows = transfersInWindow(transfers, bundle.now, windowId);
  const amounts = windowRows.map((row) => humanAmount(row.amount, decimals)).filter((row): row is string => Boolean(row));
  const threshold = largeThreshold(amounts, supplyHuman);
  const largeIn: SupplyMovement[] = [];
  const largeOut: SupplyMovement[] = [];
  const contractIn: SupplyMovement[] = [];
  const contractOut: SupplyMovement[] = [];
  const poolMoves: SupplyMovement[] = [];
  const significant: SupplyMovement[] = [];

  for (const row of windowRows) {
    const human = humanAmount(row.amount, decimals);
    if (!human) continue;
    const significantRow = isLarge(human, threshold);
    if (row.from === ZERO_ADDRESS) {
      const minted = movement(evidence, bundle, row, "inflow", "mint", row.to, row.from, decimals);
      if (minted && significantRow) significant.push(minted);
      continue;
    }
    if (row.to === ZERO_ADDRESS) {
      const burned = movement(evidence, bundle, row, "outflow", "burn", row.from, row.to, decimals);
      if (burned && significantRow) significant.push(burned);
      continue;
    }
    const toPool = pools.has(row.to);
    const fromPool = pools.has(row.from);
    if (toPool) {
      const inflow = movement(evidence, bundle, row, "inflow", "known_pool", row.to, row.from, decimals);
      if (inflow) {
        contractIn.push(inflow);
        poolMoves.push(inflow);
        if (significantRow) significant.push(inflow);
      }
    }
    if (fromPool) {
      const outflow = movement(evidence, bundle, row, "outflow", "known_pool", row.from, row.to, decimals);
      if (outflow) {
        contractOut.push(outflow);
        poolMoves.push(outflow);
        if (significantRow) significant.push(outflow);
      }
    }
    if (!toPool && !fromPool && significantRow) {
      const inflow = movement(evidence, bundle, row, "inflow", "wallet", row.to, row.from, decimals);
      const outflow = movement(evidence, bundle, row, "outflow", "wallet", row.from, row.to, decimals);
      if (inflow) {
        largeIn.push(inflow);
        significant.push(inflow);
      }
      if (outflow) largeOut.push(outflow);
    }
  }

  const ids = [...largeIn, ...largeOut, ...contractIn, ...contractOut, ...significant].flatMap((row) => row.evidenceIds);
  const claims = [];
  if (largeIn[0]) claims.push(linkClaim(`Observed ${largeIn.length} large wallet inflow(s) in the ${windowId} window.`, largeIn.flatMap((row) => row.evidenceIds)));
  if (largeOut[0]) claims.push(linkClaim(`Observed ${largeOut.length} large wallet outflow(s) in the ${windowId} window.`, largeOut.flatMap((row) => row.evidenceIds)));
  if (poolMoves[0]) claims.push(linkClaim(`Observed ${poolMoves.length} transfer(s) involving a known indexed pool.`, poolMoves.flatMap((row) => row.evidenceIds)));
  if (holders.top10Concentration) {
    claims.push(linkClaim(`Current top-10 holder share of indexed total supply is ${holders.top10Concentration}.`, holders.evidenceIds));
  }
  if (!claims.length) {
    return emptySupply(windowId, "No significant indexed supply movement was found in this window.");
  }
  return {
    availability: AVAILABILITY.AVAILABLE,
    window: windowId,
    largeWalletInflows: largeIn,
    largeWalletOutflows: largeOut,
    concentrationChange: null,
    contractInflows: contractIn,
    contractOutflows: contractOut,
    knownPoolInteractions: poolMoves,
    significantSupplyMovements: significant,
    evidenceIds: [...new Set(ids)],
    claims,
  };
}

function emptySupply(windowId: IntelWindowId, reason: string): SupplyFlowIntelligence {
  return {
    availability: AVAILABILITY.NOT_AVAILABLE,
    unavailableReason: reason,
    window: windowId,
    largeWalletInflows: [],
    largeWalletOutflows: [],
    concentrationChange: null,
    contractInflows: [],
    contractOutflows: [],
    knownPoolInteractions: [],
    significantSupplyMovements: [],
    evidenceIds: [],
    claims: [],
  };
}

function buildPhase2Changes(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  transfers: TokenTransferFact[],
  coverage: ReturnType<typeof coverageOf>,
  decimals: number | null,
  supplyHuman: string | null,
  pools: Set<string>,
  window: ChangeWindowId,
): Phase2ChangeMetrics {
  const metrics: Phase2ChangeMetrics = {};
  const now = bundle.now;
  const ms = windowMs(window);
  const currentStart = new Date(now.getTime() - ms);
  const previousStart = new Date(now.getTime() - 2 * ms);
  const deployer = (bundle.pairFiToken?.creator ?? "").toLowerCase();

  if (historyIsComplete(coverage) && decimals != null) {
    const current = censusFromTransfers({ transfers, decimals, totalSupplyHuman: supplyHuman });
    const previous = censusFromTransfers({ transfers, decimals, totalSupplyHuman: supplyHuman, before: currentStart });
    if (current.complete && previous.complete && current.holderCount != null && previous.holderCount != null) {
      const ev = evidence.indexFact({
        sourceType: SOURCE_TYPE.PAIRFI_INDEX,
        chainId: bundle.chainId,
        tokenAddress: bundle.tokenAddress,
        timestamp: now.toISOString(),
        blockNumber: current.positions[0]?.latestBlock,
        txHash: current.positions[0]?.latestTxHash,
        title: `Holder change ${window}`,
        rawFact: `Holder count current ${current.holderCount} previous ${previous.holderCount}. Top-10 share current ${current.top10ShareOfSupply ?? "not_available"} previous ${previous.top10ShareOfSupply ?? "not_available"}.`,
        structuredFact: {
          window,
          currentHolderCount: current.holderCount,
          previousHolderCount: previous.holderCount,
          currentTop10: current.top10ShareOfSupply,
          previousTop10: previous.top10ShareOfSupply,
          tokenAddress: bundle.tokenAddress,
        },
      });
      metrics.holderCountChange = metric(current.holderCount, previous.holderCount, [ev.id]);
      if (current.top10ShareOfSupply && previous.top10ShareOfSupply) {
        metrics.top10ConcentrationChange = metric(current.top10ShareOfSupply, previous.top10ShareOfSupply, [ev.id]);
      }
      const threshold = largePositionThreshold(current.positions, supplyHuman);
      if (threshold) {
        const nowLarge = walletsAtLeast(current.positions, threshold);
        const thenLarge = walletsAtLeast(previous.positions, threshold);
        const entries = [...nowLarge].filter((wallet) => !thenLarge.has(wallet) && !pools.has(wallet)).length;
        const exits = [...thenLarge].filter((wallet) => !nowLarge.has(wallet) && !pools.has(wallet)).length;
        const priorEntries = countCrossings(transfers, decimals, supplyHuman, pools, previousStart, currentStart, "entry");
        const priorExits = countCrossings(transfers, decimals, supplyHuman, pools, previousStart, currentStart, "exit");
        if (priorEntries != null && priorExits != null) {
          metrics.largeWalletEntries = metric(entries, priorEntries, [ev.id]);
          metrics.largeWalletExits = metric(exits, priorExits, [ev.id]);
        }
      }
    }
  } else if (coverage.completeness === "complete" && coverage.mode === "indexed_balances") {
    const pair = snapshotPair(bundle.holderSnapshots, currentStart, now);
    if (pair && pair.previous.holderCount != null && pair.current.holderCount != null && pair.previous.top10Concentration && pair.current.top10Concentration) {
      const ev = evidence.indexFact({
        sourceType: SOURCE_TYPE.PAIRFI_INDEX,
        chainId: bundle.chainId,
        tokenAddress: bundle.tokenAddress,
        timestamp: pair.current.capturedAt,
        title: `Holder snapshot change ${window}`,
        rawFact: `Snapshot holder count ${pair.current.holderCount} vs ${pair.previous.holderCount}.`,
        structuredFact: {
          window,
          current: pair.current,
          previous: pair.previous,
          tokenAddress: bundle.tokenAddress,
        },
      });
      metrics.holderCountChange = metric(pair.current.holderCount, pair.previous.holderCount, [ev.id]);
      metrics.top10ConcentrationChange = metric(pair.current.top10Concentration, pair.previous.top10Concentration, [ev.id]);
    }
  }

  if (windowIsCovered(coverage, now, window) && decimals != null) {
    const currentRows = transfers.filter((row) => inRange(row.timestamp, currentStart, new Date(now.getTime() + 1)));
    const previousRows = transfers.filter((row) => inRange(row.timestamp, previousStart, currentStart));
    const currentSig = significantCount(currentRows, decimals, supplyHuman);
    const previousSig = significantCount(previousRows, decimals, supplyHuman);
    if (currentSig != null && previousSig != null) {
      const sample = currentRows[0] ?? previousRows[0];
      const ev = evidence.indexFact({
        sourceType: SOURCE_TYPE.PAIRFI_INDEX,
        chainId: bundle.chainId,
        tokenAddress: bundle.tokenAddress,
        txHash: sample?.txHash,
        blockNumber: sample?.blockNumber,
        timestamp: sample?.timestamp ?? now.toISOString(),
        title: `Significant transfers ${window}`,
        rawFact: `Significant transfers current ${currentSig} previous ${previousSig}.`,
        structuredFact: { window, currentSig, previousSig, tokenAddress: bundle.tokenAddress },
      });
      metrics.significantTransferCount = metric(currentSig, previousSig, [ev.id]);
      const currentNet = signedSupplyNet(currentRows, decimals, pools);
      const previousNet = signedSupplyNet(previousRows, decimals, pools);
      if (currentNet && previousNet) metrics.supplyFlowNetChange = metric(currentNet, previousNet, [ev.id]);
    }
    if (deployer && historyIsComplete(coverage)) {
      const count = (rows: TokenTransferFact[]) => rows.filter((row) => row.from === deployer || row.to === deployer).length;
      const sample = transfers.find((row) => row.from === deployer || row.to === deployer);
      const ev = evidence.indexFact({
        sourceType: SOURCE_TYPE.PAIRFI_INDEX,
        chainId: bundle.chainId,
        tokenAddress: bundle.tokenAddress,
        walletAddress: deployer,
        txHash: sample?.txHash,
        blockNumber: sample?.blockNumber,
        timestamp: sample?.timestamp ?? now.toISOString(),
        title: `Deployer transfers ${window}`,
        rawFact: `Deployer-associated address ${deployer} transfers current ${count(currentRows)} previous ${count(previousRows)}.`,
        structuredFact: { wallet: deployer, current: count(currentRows), previous: count(previousRows) },
      });
      metrics.deployerTransferCounts = { current: count(currentRows), previous: count(previousRows), evidenceIds: [ev.id] };
    }
  }
  return metrics;
}

function countCrossings(
  transfers: TokenTransferFact[],
  decimals: number,
  supplyHuman: string | null,
  pools: Set<string>,
  start: Date,
  end: Date,
  kind: "entry" | "exit",
): number | null {
  const before = censusFromTransfers({ transfers, decimals, totalSupplyHuman: supplyHuman, before: start });
  const after = censusFromTransfers({ transfers, decimals, totalSupplyHuman: supplyHuman, before: end });
  if (!before.complete || !after.complete) return null;
  const threshold = largePositionThreshold(after.positions, supplyHuman);
  if (!threshold) return null;
  const thenLarge = walletsAtLeast(before.positions, threshold);
  const nowLarge = walletsAtLeast(after.positions, threshold);
  if (kind === "entry") return [...nowLarge].filter((wallet) => !thenLarge.has(wallet) && !pools.has(wallet)).length;
  return [...thenLarge].filter((wallet) => !nowLarge.has(wallet) && !pools.has(wallet)).length;
}

function significantCount(rows: TokenTransferFact[], decimals: number, supplyHuman: string | null): number | null {
  const amounts = rows.map((row) => humanAmount(row.amount, decimals)).filter((row): row is string => Boolean(row));
  const threshold = largeThreshold(amounts.length ? amounts : ["0"], supplyHuman);
  if (!threshold) return rows.length === 0 && supplyHuman ? 0 : null;
  return amounts.filter((amount) => isLarge(amount, threshold)).length;
}

function signedSupplyNet(rows: TokenTransferFact[], decimals: number, pools: Set<string>): string | null {
  const parts: string[] = [];
  for (const row of rows) {
    const human = humanAmount(row.amount, decimals);
    if (!human) return null;
    if (row.to !== ZERO_ADDRESS && !pools.has(row.to)) parts.push(human);
    if (row.from !== ZERO_ADDRESS && !pools.has(row.from)) parts.push(subPlainStr("0", human));
  }
  return sumPlain(parts);
}

function metric(current: string | number, previous: string | number, evidenceIds: string[]): ChangeMetric {
  return {
    current,
    previous,
    delta: deltaValue(current, previous),
    pct: pctChange(current, previous),
    evidenceIds,
  };
}

export function deployerTransfersInWindow(bundle: DyorBundle, address: string, windowId: IntelWindowId): TokenTransferFact[] {
  const coverage = coverageOf(bundle);
  if (!windowIsCovered(coverage, bundle.now, windowId)) return [];
  const wallet = address.toLowerCase();
  return transfersInWindow(bundle.transfers ?? [], bundle.now, windowId).filter((row) => row.from === wallet || row.to === wallet);
}
