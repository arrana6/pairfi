import type { NextRequest } from "next/server";
import { postConsent } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST(req: NextRequest) {
  return postConsent(req);
}
