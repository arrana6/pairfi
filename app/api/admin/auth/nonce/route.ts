import { withNativeApi } from "@/lib/native-api";
import { generateSiweNonce } from "viem/siwe";
import { prisma } from "@/lib/db";
import { error, json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

async function localPOST() {
  const nonce = generateSiweNonce();
  try {
    await prisma.adminNonce.create({ data: { nonce, expiresAt: new Date(Date.now() + 5 * 60_000) } });
    // Housekeeping failure must not invalidate the challenge that was just persisted.
    await prisma.adminNonce.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
    return json({ nonce }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return error("Admin sign-in storage is unavailable. The wallet is connected, but the native database must be restored before signing in.", 503, undefined, "ADMIN_STORAGE_UNAVAILABLE");
  }
}

export const POST = withNativeApi(localPOST);
