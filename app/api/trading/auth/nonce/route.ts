import { issueNonce } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST() {
  return issueNonce();
}
