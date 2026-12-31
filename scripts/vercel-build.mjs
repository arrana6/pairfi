import { spawnSync } from "node:child_process";

// prisma generate reads prisma.config.ts, which requires DATABASE_URL.
// Dummy URL is generate-only: this script never opens a database and never
// runs hosted-migrate.mjs.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://build:dummy@127.0.0.1:5432/build";
}

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run("pnpm", ["exec", "prisma", "generate"]);
run("pnpm", ["exec", "next", "build", "--webpack"]);
// Fail the Vercel build if Discovery SQL or 46630 artifacts are missing from
// API, page, or proxy traces. This does not open RPC, a database, or writers.
run("pnpm", ["validate:deployment-bundle"]);
run("pnpm", ["validate:runtime-file-tracing"]);
