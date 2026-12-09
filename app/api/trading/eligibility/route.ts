import type { NextRequest } from "next/server";
import { getEligibility } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  return getEligibility(req.nextUrl.searchParams.get("pairId"));
}
