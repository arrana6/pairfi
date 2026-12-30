import { withNativeApi } from "@/lib/native-api";
import { prisma } from "@/lib/db";
import { error, isAddress, isBytes32, json } from "@/lib/api/serialize";
import { isLiveData } from "@/lib/data/mode";
import { computePairPosition, tradeToAccountingInput, USD_SCALE } from "@/lib/position-accounting";
import { formatUnits } from "viem";

export const dynamic = "force-dynamic";

function usdFromRaw(raw: bigint | null): string | null {
  if (raw === null) return null;
  const neg = raw < 0n;
  const body = formatUnits(neg ? -raw : raw, USD_SCALE);
  return neg ? `-${body}` : body;
}

async function localGET(_req: Request, { params }: { params: Promise<{ pairId: string; wallet: string }> }) {
  try {
    const { pairId, wallet } = await params;
    if (!isBytes32(pairId)) return error("Invalid pair id");
    if (!isAddress(wallet)) return error("Invalid wallet");
    const id = pairId.toLowerCase();
    const w = wallet.toLowerCase();

    if (isLiveData()) {
      return json({
        pairId: id,
        wallet: w,
        quoteDecimals: 18,
        quoteSymbol: "",
        baseDecimals: 18,
        quantityRaw: "0",
        costBasisQuoteRaw: "0",
        costBasisUsd: null,
        realizedPnlQuoteRaw: "0",
        realizedPnlUsd: null,
        buyCount: 0,
        sellCount: 0,
        usdComplete: false,
        usdSource: "unavailable" as const,
        available: false,
      });
    }

    const pair = await prisma.pair.findUnique({
      where: { pairId: id },
      include: { quote: { select: { symbol: true, decimals: true } } },
    });
    if (!pair) return error("Market not found", 404);

    const trades = await prisma.trade.findMany({
      where: { pairId: id, wallet: w },
      orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
    });

    const acc = computePairPosition(
      trades.map((t) =>
        tradeToAccountingInput({
          pairId: t.pairId,
          side: t.side,
          amountIn: t.amountIn.toFixed(0),
          amountOut: t.amountOut.toFixed(0),
          valueUsd: t.valueUsd.toFixed(),
          fee: t.fee.toFixed(0),
          timestamp: t.timestamp.toISOString(),
          logIndex: t.logIndex,
          blockNumber: t.blockNumber.toString(),
        }),
      ),
      id,
    );

    return json({
      pairId: id,
      wallet: w,
      quoteDecimals: pair.quote.decimals,
      quoteSymbol: pair.quote.symbol,
      baseDecimals: 18,
      quantityRaw: acc.quantityRaw.toString(),
      costBasisQuoteRaw: acc.costBasisQuoteRaw.toString(),
      costBasisUsd: usdFromRaw(acc.costBasisUsdRaw),
      realizedPnlQuoteRaw: acc.realizedPnlQuoteRaw.toString(),
      realizedPnlUsd: usdFromRaw(acc.realizedPnlUsdRaw),
      buyCount: acc.buyCount,
      sellCount: acc.sellCount,
      usdComplete: acc.usdComplete,
      usdSource: acc.usdComplete ? ("indexed_trade_value" as const) : ("unavailable" as const),
      available: true,
    });
  } catch {
    return error("Data is temporarily unavailable", 503, undefined, "UPSTREAM_UNAVAILABLE");
  }
}

export const GET = withNativeApi(localGET);
