import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { error, intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const id = pairId.toLowerCase();
  const pair = await prisma.pair.findUnique({ where: { pairId: id }, select: { baseToken: true, bondingCurve: true, ammPool: true, totalSupply: true } });
  if (!pair) return error("Market not found", 404);
  const limit = intParam(req.nextUrl.searchParams.get("limit"), 50, 500);
  const holders = await prisma.holder.findMany({
    where: { tokenAddress: pair.baseToken, balance: { gt: 0 } },
    orderBy: { balance: "desc" },
    take: limit,
  });
  const protocolAddresses = [pair.bondingCurve, pair.ammPool].filter(Boolean);
  return json({
    totalSupply: pair.totalSupply,
    holders: holders.map((h) => ({
      wallet: h.wallet,
      balance: h.balance,
      share: pair.totalSupply.gt(0) ? h.balance.div(pair.totalSupply).mul(100).toFixed(4) : "0",
      label: h.wallet === pair.bondingCurve ? "Bonding curve" : h.wallet === pair.ammPool ? "AMM pool" : null,
      isProtocol: protocolAddresses.includes(h.wallet),
    })),
  });
}
