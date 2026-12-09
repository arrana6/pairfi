import type { NextRequest } from "next/server";
import { postAuthorization } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST(req: NextRequest) {
  return postAuthorization(req);
}
