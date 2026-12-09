import type { NextRequest } from "next/server";
import { postIntent } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST(req: NextRequest) {
  return postIntent(req);
}
