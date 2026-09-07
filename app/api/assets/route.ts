import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

/** Quote assets from the on-chain registry (indexed). Only ACTIVE assets are selectable for launches. */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  const type = sp.get("type");
  const assets = await prisma.asset.findMany({
    where: {
      ...(status ? { status: status as never } : {}),
      ...(type ? { type: type as never } : {}),
    },
    orderBy: [{ volumeTotalUsd: "desc" }, { symbol: "asc" }],
  });
  return json({ assets });
}
