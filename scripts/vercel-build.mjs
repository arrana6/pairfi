import { spawnSync } from "node:child_process";

// prisma generate reads prisma.config.ts, which requires DATABASE_URL.
// Dummy URL is generate-only: this script never opens a database and never
// runs hosted-migrate.mjs.
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "postgresql://build:dummy@127.0.0.1:5432/build";
}

const generateResult = spawnSync("pnpm", ["exec", "prisma", "generate"], {
  stdio: "inherit",
  env: process.env,
});
if (generateResult.status !== 0) {
  process.exit(generateResult.status ?? 1);
}

const buildResult = spawnSync("pnpm", ["exec", "next", "build", "--webpack"], {
  stdio: "inherit",
  env: process.env,
});
process.exit(buildResult.status ?? 1);
