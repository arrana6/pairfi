import type { NextRequest } from "next/server";
import { verifySiwe } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST(req: NextRequest) {
  return verifySiwe(req);
}
