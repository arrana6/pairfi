import { AVAILABILITY, SOURCE_TYPE, TOP_WALLET_LIMIT } from "../constants";
import { EvidenceBag, linkClaim } from "../evidence";
import { cmpSigned, humanizeRaw, sumPlain } from "../math";
import { walletLabel } from "../policy";
import type { DyorBundle, HolderRow, SupplyActivity, WalletActivity } from "../types";
import { parsePlain, formatPlain, divPlain } from "@/lib/decimal-plain";

function share(part: string, whole: string | null): string | null {
  if (!whole) return null;
  const a = parsePlain(part);
  const b = parsePlain(whole);
  if (!a || !b || b.unscaled === 0n) return null;
  const ratio = divPlain(a, b, 8);
  if (!ratio) return null;
  return formatPlain(ratio, { maxFrac: 8, grouping: false, stripTrailing: true });
}

export function buildSupplyActivity(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  wallets: WalletActivity,
): SupplyActivity {
  const totalSupply = bundle.asset?.totalSupply ?? bundle.pairFiToken?.totalSupply ?? null;
  const holders = bundle.pairFiHolders;
  const decimals = bundle.asset?.decimals ?? 18;

  if (!holders || holders.length === 0) {
    const ev = evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: bundle.chainId,
      tokenAddress: bundle.tokenAddress,
      title: "Holder snapshot unavailable",
      rawFact: "No holder balance rows were present for this token. Holder count and concentration are not available.",
      structuredFact: { holderRows: 0, totalSupply },
    });
    const claims = [linkClaim("Data is unavailable for holder concentration. PairFi did not invent a holder count.", [ev.id])];
    if (totalSupply) {
      claims.push(linkClaim(`Indexed total supply is ${totalSupply}.`, [ev.id]));
    }
    return {
      availability: totalSupply ? AVAILABILITY.AVAILABLE : AVAILABILITY.NOT_AVAILABLE,
      unavailableReason: totalSupply ? undefined : "Total supply and holder rows are not available.",
      totalSupply,
      holderCount: null,
      holderConcentration: AVAILABILITY.NOT_AVAILABLE,
      topWallets: [],
      concentrationObservableTop1: null,
      concentrationObservableTop10: null,
      concentrationTotalSupplyTop1: null,
      largeInbound: wallets.largestBuyers,
      largeOutbound: wallets.largestSellers,
      historicalConcentration: AVAILABILITY.NOT_AVAILABLE,
      evidenceIds: [ev.id],
      claims,
    };
  }

  const humanBalances = holders.map((h) => ({
    wallet: h.wallet,
    raw: h.balance,
    human: humanizeRaw(h.balance, decimals) ?? h.balance,
  }));
  const observable = sumPlain(humanBalances.map((h) => h.human));
  const sorted = humanBalances.slice().sort((a, b) => cmpSigned(b.human, a.human));
  const topWallets: HolderRow[] = sorted.slice(0, TOP_WALLET_LIMIT).map((h) => {
    const ev = evidence.indexFact({
      sourceType: SOURCE_TYPE.PAIRFI_INDEX,
      chainId: bundle.chainId,
      tokenAddress: bundle.tokenAddress,
      walletAddress: h.wallet,
      title: "Indexed holder balance",
      rawFact: `${walletLabel(h.wallet)} observable balance=${h.human}.`,
      structuredFact: { wallet: h.wallet, balance: h.raw, balanceHuman: h.human },
    });
    return {
      wallet: h.wallet,
      label: walletLabel(h.wallet),
      balance: h.raw,
      balanceHuman: h.human,
      shareOfObservable: share(h.human, observable),
      shareOfTotalSupply: share(h.human, totalSupply),
      evidenceIds: [ev.id],
    };
  });

  const top1 = sorted[0]?.human ?? "0";
  const top10 = sumPlain(sorted.slice(0, 10).map((h) => h.human));
  const ev = evidence.indexFact({
    sourceType: SOURCE_TYPE.PAIRFI_INDEX,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    title: "Observable holder concentration",
    rawFact: `Observable holder rows=${holders.length} top1=${top1} top10=${top10} observableSum=${observable}.`,
    structuredFact: {
      holderRows: holders.length,
      observableSum: observable,
      top1,
      top10,
      totalSupply,
    },
  });

  return {
    availability: AVAILABILITY.AVAILABLE,
    totalSupply,
    holderCount: holders.length,
    holderConcentration: AVAILABILITY.AVAILABLE,
    topWallets,
    concentrationObservableTop1: share(top1, observable),
    concentrationObservableTop10: share(top10, observable),
    concentrationTotalSupplyTop1: share(top1, totalSupply),
    largeInbound: wallets.largestBuyers,
    largeOutbound: wallets.largestSellers,
    historicalConcentration: AVAILABILITY.NOT_AVAILABLE,
    evidenceIds: [ev.id, ...topWallets.flatMap((w) => w.evidenceIds)],
    claims: [
      linkClaim(`Observed ${holders.length} indexed holder row(s). This is not a global holder census unless the index is complete.`, [ev.id]),
      linkClaim(`Observable top-1 share of indexed balances is ${share(top1, observable) ?? "not_available"}.`, [ev.id]),
    ],
  };
}
