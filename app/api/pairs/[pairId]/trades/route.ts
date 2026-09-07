import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { intParam, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const { pairId } = await params;
  const limit = intParam(req.nextUrl.searchParams.get("limit"), 50, 500);
  const wallet = req.nextUrl.searchParams.get("wallet")?.toLowerCase();
  const trades = await prisma.trade.findMany({
    where: { pairId: pairId.toLowerCase(), ...(wallet ? { wallet } : {}) },
    orderBy: [{ timestamp: "desc" }, { logIndex: "desc" }],
    take: limit,
  });
  return json({ trades });
}
