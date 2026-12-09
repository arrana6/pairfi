import { devSession } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST() {
  return devSession();
}
