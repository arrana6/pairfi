import { generateSiweNonce } from "viem/siwe";
import { prisma } from "@/lib/db";
import { json } from "@/lib/api/serialize";

export const dynamic = "force-dynamic";

export async function POST() {
  const nonce = generateSiweNonce();
  await prisma.adminNonce.create({ data: { nonce, expiresAt: new Date(Date.now() + 5 * 60_000) } });
  await prisma.adminNonce.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  return json({ nonce });
}
