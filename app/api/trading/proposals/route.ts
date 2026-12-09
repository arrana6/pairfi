import type { NextRequest } from "next/server";
import { postProposal } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST(req: NextRequest) {
  return postProposal(req);
}
