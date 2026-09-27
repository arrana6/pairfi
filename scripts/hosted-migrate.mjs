import { spawnSync } from "node:child_process";

/**
 * Additive `prisma migrate deploy` on hosted Vercel builds only.
 * Does not reset Prisma, force-push schema, or drop the database.
 *
 * Preview Neon is reached through a pooler. Concurrent Vercel builds can fail
 * Prisma's migrate advisory lock (P1002, 10s). Retry lock timeouts instead of
 * failing Next.js when another build already holds the lock.
 */
if (process.env.VERCEL !== "1") {
  process.exit(0);
}

// Storage rollout requires a separately approved maintenance window. Fail BEFORE
// connecting, migrating, or building an application against the old schema.
if (process.env.PAIRFI_DISCOVERY_STORAGE_ROLLOUT_APPROVED !== "true") {
  console.error("[pairfi] Storage schema rollout is not approved. Hosted build blocked before database access.");
  process.exit(1);
}

if (!process.env.DATABASE_URL) {
  console.error("[pairfi] DATABASE_URL is required on Vercel. Refusing to build without Postgres.");
  process.exit(1);
}

function runPrisma(args) {
  return spawnSync("pnpm", ["exec", "prisma", ...args], {
    encoding: "utf8",
    env: process.env,
  });
}

function echo(result) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

function combined(result) {
  return `${result.stdout ?? ""}${result.stderr ?? ""}`;
}

function isLockTimeout(result) {
  return /P1002|advisory lock/i.test(combined(result));
}

function schemaUpToDate(result) {
  return /Database schema is up to date/i.test(combined(result));
}

function hasPendingMigrations(result) {
  return /not yet been applied|Following migration|pending migrations/i.test(combined(result));
}

function retryUntil(label, args, succeedIf) {
  const attempts = 6;
  for (let i = 1; i <= attempts; i++) {
    console.log(`[pairfi] ${label} (attempt ${i}/${attempts})`);
    const result = runPrisma(args);
    echo(result);
    if (succeedIf(result)) return result;
    if (!isLockTimeout(result) || i === attempts) {
      process.exit(result.status ?? 1);
    }
    const wait = Math.min(20, 4 * i);
    console.warn(`[pairfi] prisma migrate advisory lock timeout (P1002). Retrying in ${wait}s.`);
    spawnSync("sleep", [String(wait)]);
  }
  process.exit(1);
}

console.log("[pairfi] applying prisma migrate deploy (additive, hosted)");
const status = retryUntil("prisma migrate status", ["migrate", "status"], (result) => {
  return !result.status || schemaUpToDate(result) || hasPendingMigrations(result);
});

if (hasPendingMigrations(status)) {
  retryUntil("prisma migrate deploy", ["migrate", "deploy"], (result) => !result.status);
} else {
  console.log("[pairfi] no pending Prisma migrations; skipping migrate deploy");
}

if (process.env.PAIRFI_UNSEED_PREVIEW_FIXTURES === "true") {
  console.log("[pairfi] removing Preview seed fixtures (targeted 0xf1eed0 identities only)");
  const unseed = spawnSync("pnpm", ["exec", "tsx", "scripts/unseed-preview-fixtures.ts"], {
    stdio: "inherit",
    env: process.env,
  });
  process.exit(unseed.status ?? 1);
}
