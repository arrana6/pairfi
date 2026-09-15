import { spawnSync } from "node:child_process";

/**
 * Additive `prisma migrate deploy` on hosted Vercel builds only.
 * Does not reset Prisma, force-push schema, or drop the database.
 */
if (process.env.VERCEL !== "1") {
  process.exit(0);
}

if (!process.env.DATABASE_URL) {
  console.error("[pairfi] DATABASE_URL is required on Vercel. Refusing to build without Postgres.");
  process.exit(1);
}

console.log("[pairfi] applying prisma migrate deploy (additive, hosted)");
const result = spawnSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
  stdio: "inherit",
  env: process.env,
});
if (result.status) process.exit(result.status ?? 1);

if (process.env.PAIRFI_UNSEED_PREVIEW_FIXTURES === "true") {
  console.log("[pairfi] removing Preview seed fixtures (targeted 0xf1eed0 identities only)");
  const unseed = spawnSync("pnpm", ["exec", "tsx", "scripts/unseed-preview-fixtures.ts"], {
    stdio: "inherit",
    env: process.env,
  });
  process.exit(unseed.status ?? 1);
}
