import {
  AVAILABILITY,
  LARGE_SWAP_MIN_SAMPLE,
  LARGE_SWAP_PERCENTILE,
  NET_FLOW_LIMIT,
  REPEATED_MIN,
  SOURCE_TYPE,
  TOP_WALLET_LIMIT,
  type IntelWindowId,
} from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { absPlain, cmpSigned, humanizeRaw, inWindow, percentileThreshold, subPlainStr, sumPlain, windowMs } from "../math";
import { walletLabel } from "../policy";
import type { DyorBundle, WalletActivity, WalletFlow } from "../types";

export function buildWalletActivity(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  windowId: IntelWindowId,
): WalletActivity {
  const note = "Anonymous wallets are identified only as wallet 0x…. PairFi does not assign real-world investor identity.";
  const ms = windowMs(windowId);
  const windowSwaps = bundle.swaps.filter((s) => inWindow(s.timestamp, bundle.now, ms) && s.trader && s.side !== "UNKNOWN");
  if (windowSwaps.length === 0) {
    return emptyWallets(windowId, note, AVAILABILITY.NOT_AVAILABLE, "No indexed swaps with a known trader and derivable side were found in this window.");
  }

  const decimals = bundle.asset?.decimals ?? 18;
  const grouped = new Map<string, { buys: string[]; sells: string[]; buyCount: number; sellCount: number; first: string; last: string; hashes: string[] }>();
  for (const swap of windowSwaps) {
    const key = swap.trader!.toLowerCase();
    const cur = grouped.get(key) ?? {
      buys: [],
      sells: [],
      buyCount: 0,
      sellCount: 0,
      first: swap.timestamp,
      last: swap.timestamp,
      hashes: [],
    };
    const human = humanizeRaw(swap.baseAmount, decimals) ?? absPlain(swap.baseAmount);
    if (swap.side === "BUY") {
      cur.buys.push(human);
      cur.buyCount += 1;
    } else {
      cur.sells.push(human);
      cur.sellCount += 1;
    }
    if (Date.parse(swap.timestamp) < Date.parse(cur.first)) cur.first = swap.timestamp;
    if (Date.parse(swap.timestamp) > Date.parse(cur.last)) cur.last = swap.timestamp;
    cur.hashes.push(swap.txHash);
    grouped.set(key, cur);
  }

  const flows: WalletFlow[] = [...grouped.entries()].map(([wallet, row]) => {
    const ev = evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: bundle.chainId,
      tokenAddress: bundle.tokenAddress,
      walletAddress: wallet,
      timestamp: row.last,
      title: "Wallet swap flow",
      rawFact: `${walletLabel(wallet)} buyCount=${row.buyCount} sellCount=${row.sellCount} txs=${row.hashes.slice(0, 8).join(",")}.`,
      structuredFact: {
        wallet,
        buyCount: row.buyCount,
        sellCount: row.sellCount,
        buyBase: sumPlain(row.buys),
        sellBase: sumPlain(row.sells),
        txHashes: row.hashes,
      },
    });
    return {
      wallet,
      label: walletLabel(wallet),
      buyBase: sumPlain(row.buys),
      sellBase: sumPlain(row.sells),
      netBase: subPlainStr(sumPlain(row.buys), sumPlain(row.sells)),
      buyCount: row.buyCount,
      sellCount: row.sellCount,
      firstObservedAt: row.first,
      lastObservedAt: row.last,
      evidenceIds: [ev.id],
    };
  });

  const largestBuyers = flows.filter((f) => cmpSigned(f.buyBase, "0") > 0).sort((a, b) => cmpSigned(b.buyBase, a.buyBase)).slice(0, TOP_WALLET_LIMIT);
  const largestSellers = flows.filter((f) => cmpSigned(f.sellBase, "0") > 0).sort((a, b) => cmpSigned(b.sellBase, a.sellBase)).slice(0, TOP_WALLET_LIMIT);
  const netFlows = flows.filter((f) => cmpSigned(f.netBase, "0") !== 0).sort((a, b) => cmpSigned(absPlain(b.netBase), absPlain(a.netBase))).slice(0, NET_FLOW_LIMIT);
  const repeatedBuyers = flows.filter((f) => f.buyCount >= REPEATED_MIN);
  const repeatedSellers = flows.filter((f) => f.sellCount >= REPEATED_MIN);

  const buySizes = windowSwaps.filter((s) => s.side === "BUY").map((s) => humanizeRaw(s.baseAmount, decimals) ?? absPlain(s.baseAmount));
  const sellSizes = windowSwaps.filter((s) => s.side === "SELL").map((s) => humanizeRaw(s.baseAmount, decimals) ?? absPlain(s.baseAmount));
  const buyThreshold = buySizes.length >= LARGE_SWAP_MIN_SAMPLE ? percentileThreshold(buySizes, LARGE_SWAP_PERCENTILE) : null;
  const sellThreshold = sellSizes.length >= LARGE_SWAP_MIN_SAMPLE ? percentileThreshold(sellSizes, LARGE_SWAP_PERCENTILE) : null;
  const largeBuyerCount = buyThreshold ? flows.filter((f) => cmpSigned(f.buyBase, buyThreshold) >= 0).length : null;
  const largeSellerCount = sellThreshold ? flows.filter((f) => cmpSigned(f.sellBase, sellThreshold) >= 0).length : null;

  const firstOverall = firstSeenByWallet(bundle);
  const newLargePositionWallets = flows.filter((f) => {
    const overall = firstOverall.get(f.wallet);
    const firstInWindow = !overall || Date.parse(overall) >= bundle.now.getTime() - ms;
    const large = buyThreshold ? cmpSigned(f.netBase, buyThreshold) >= 0 : cmpSigned(f.netBase, f.buyBase) === 0 && cmpSigned(f.buyBase, "0") > 0 && largestBuyers.some((b) => b.wallet === f.wallet);
    return firstInWindow && large && cmpSigned(f.netBase, "0") > 0;
  });

  const ids = flows.flatMap((f) => f.evidenceIds);
  const claims = [
    linkClaim(`Observed net token flow for ${flows.length} wallet(s) with a known trader in the ${windowId} window.`, ids),
  ];
  if (largestBuyers[0]) {
    claims.push(linkClaim(`The largest observable buyer was ${largestBuyers[0].label} with buy-side base volume ${largestBuyers[0].buyBase}.`, largestBuyers[0].evidenceIds));
  }
  if (largestSellers[0]) {
    claims.push(linkClaim(`The largest observable seller was ${largestSellers[0].label} with sell-side base volume ${largestSellers[0].sellBase}.`, largestSellers[0].evidenceIds));
  }
  if (largeBuyerCount == null) {
    claims.push(linkClaim(`Large-buyer classification is not available because fewer than ${LARGE_SWAP_MIN_SAMPLE} buy-side swaps were indexed.`, ids));
  }

  return {
    availability: AVAILABILITY.AVAILABLE,
    window: windowId,
    note,
    largestBuyers,
    largestSellers,
    netFlows,
    newLargePositionWallets,
    repeatedBuyers,
    repeatedSellers,
    largeBuyerCount,
    largeSellerCount,
    evidenceIds: ids,
    claims,
  };
}

export function emptyWallets(
  windowId: IntelWindowId,
  note: string,
  availability = AVAILABILITY.NOT_AVAILABLE,
  unavailableReason?: string,
): WalletActivity {
  return {
    availability,
    unavailableReason,
    window: windowId,
    note,
    largestBuyers: [],
    largestSellers: [],
    netFlows: [],
    newLargePositionWallets: [],
    repeatedBuyers: [],
    repeatedSellers: [],
    largeBuyerCount: null,
    largeSellerCount: null,
    evidenceIds: [],
    claims: [],
  };
}

function firstSeenByWallet(bundle: DyorBundle): Map<string, string> {
  const out = new Map<string, string>();
  for (const swap of bundle.swaps) {
    if (!swap.trader) continue;
    const key = swap.trader.toLowerCase();
    const prev = out.get(key);
    if (!prev || Date.parse(swap.timestamp) < Date.parse(prev)) out.set(key, swap.timestamp);
  }
  return out;
}
