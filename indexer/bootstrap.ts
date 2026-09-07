import { prisma } from "@/lib/db";

/**
 * Seed SUPER_ADMIN records for wallets listed in ADMIN_BOOTSTRAP_WALLETS. This only grants access to the
 * admin portal UI; every on-chain action is still gated by the ProtocolAccessManager roles held by the
 * signing wallet, so a database role can never escalate on-chain permissions.
 */
export async function bootstrapAdmins() {
  const raw = process.env.ADMIN_BOOTSTRAP_WALLETS ?? "";
  const wallets = raw
    .split(",")
    .map((w) => w.trim().toLowerCase())
    .filter((w) => /^0x[0-9a-f]{40}$/.test(w));
  for (const wallet of wallets) {
    await prisma.adminUser.upsert({
      where: { wallet },
      create: { wallet, roles: ["SUPER_ADMIN"], label: "Bootstrap admin" },
      update: {},
    });
  }
}
