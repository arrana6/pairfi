import { withNativeApi } from "@/lib/native-api";
import { erc20Abi, type Address } from "viem";
import { prisma } from "@/lib/db";
import { adminRoute } from "@/lib/admin/route";
import { publicClient } from "@/lib/admin/auth";
import { json } from "@/lib/api/serialize";
import { loadDeployment } from "@/lib/chain/deployment.server";
import { activeChain } from "@/lib/chain/config";
import { rawToDecimal, toNumber } from "@/lib/analytics/math";
import { BondingCurveAbi } from "@/lib/abis";

export const dynamic = "force-dynamic";

/** Treasury balances are read live from chain; the database only supplies the asset list and history. */
const localGET = adminRoute(undefined, async () => {
  const { treasury } = loadDeployment(activeChain.id);
  const [assets, txs, proposals, pairs, feeEvents] = await Promise.all([
    prisma.asset.findMany(),
    prisma.treasuryTransaction.findMany({ orderBy: { timestamp: "desc" }, take: 100 }),
    prisma.multisigProposal.findMany({ where: { kind: "TREASURY_WITHDRAWAL" }, orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.pair.findMany({ include: { quote: true } }),
    prisma.protocolFeeEvent.findMany({ orderBy: { timestamp: "desc" }, take: 100, include: { pair: { include: { quote: true, base: true } } } }).catch(() => []),
  ]);

  const balances: { token: string; symbol: string; decimals: number; balance: string; valueUsd: number }[] = [];
  if (treasury) {
    const native = await publicClient.getBalance({ address: treasury }).catch(() => 0n);
    balances.push({ token: "0x0000000000000000000000000000000000000000", symbol: activeChain.nativeCurrency.symbol, decimals: 18, balance: native.toString(), valueUsd: 0 });
    for (const a of assets) {
      const bal = await publicClient.readContract({ address: a.address as Address, abi: erc20Abi, functionName: "balanceOf", args: [treasury] }).catch(() => 0n);
      balances.push({ token: a.address, symbol: a.symbol, decimals: a.decimals, balance: bal.toString(), valueUsd: toNumber(rawToDecimal(bal, a.decimals).mul(a.priceUsd ?? 0)) });
    }
  }

  // protocol fees still sitting in curves (claimable to treasury via sweepProtocolFees)
  let unsweptUsd = 0;
  const unswept: { pairId: string; curve: string; symbol: string; amount: string; valueUsd: number }[] = [];
  for (const p of pairs) {
    const acc = await publicClient.readContract({ address: p.bondingCurve as Address, abi: BondingCurveAbi, functionName: "protocolFeesAccrued" }).catch(() => 0n);
    if (acc > 0n) {
      const v = toNumber(rawToDecimal(acc, p.quote.decimals).mul(p.quote.priceUsd ?? 0));
      unsweptUsd += v;
      unswept.push({ pairId: p.pairId, curve: p.bondingCurve, symbol: p.quote.symbol, amount: acc.toString(), valueUsd: v });
    }
  }

  return json({
    treasury,
    balances,
    totalUsd: balances.reduce((s, b) => s + b.valueUsd, 0),
    unswept,
    unsweptUsd,
    feeEvents: feeEvents.map((e) => ({
      id: e.id,
      pairId: e.pairId,
      market: `${e.pair.base.symbol}/${e.pair.quote.symbol}`,
      asset: e.asset,
      source: e.source,
      amount: e.amount.toString(),
      txHash: e.txHash,
      timestamp: e.timestamp.toISOString(),
    })),
    transactions: txs,
    proposals,
  });
});

export const GET = withNativeApi(localGET);
