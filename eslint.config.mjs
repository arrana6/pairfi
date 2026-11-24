import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Foundry project (Solidity toolchain, vendored libs, build output)
    "contracts/**",
    // Standalone trading engine. It has its own tsconfig and must stay out of the Next build.
    "trading-system/**",
    // Generated Prisma client
    "lib/generated/**",
  ]),
]);

export default eslintConfig;
