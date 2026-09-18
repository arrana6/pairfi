/**
 * Targeted Preview-seed cleanup. Fail-closed.
 *
 * Requires PAIRFI_UNSEED_PREVIEW_FIXTURES=true.
 * Refuses VERCEL_ENV=production and localhost DATABASE_URL.
 * Deletes only 0xf1eed0… PVC/PV2/PV4 fixture identities from previewSeedUpsertKeys().
 */
import "dotenv/config";
import { prisma } from "@/lib/db";
import { isLocalDatabaseUrl } from "@/lib/preview/database-meta";
import { unseedPreviewFixtures } from "@/lib/preview/unseed";

const FLAG = "PAIRFI_UNSEED_PREVIEW_FIXTURES";

function assertAuthorized(): void {
  if (process.env[FLAG] !== "true") {
    throw new Error(`${FLAG} must be exactly "true". Unseed aborted without writing.`);
  }
  if ((process.env.VERCEL_ENV ?? "").trim().toLowerCase() === "production") {
    throw new Error("VERCEL_ENV=production is not allowed for preview unseed. Aborted without writing.");
  }
  if (isLocalDatabaseUrl(process.env.DATABASE_URL)) {
    throw new Error("Refusing localhost DATABASE_URL. Point at hosted Preview Postgres. Aborted without writing.");
  }
}

async function main() {
  assertAuthorized();
  const report = await unseedPreviewFixtures(prisma);
  console.log("[pairfi] preview fixtures unseeded", JSON.stringify(report));
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
