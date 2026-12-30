import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    ".local/**",
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Foundry project (Solidity toolchain, vendored libs, build output)
    "contracts/**",
    // Generated Prisma client
    "lib/generated/**",
    // Ops evidence fixtures (CommonJS harnesses, not app source)
    "docs/market-terminal/evidence/**",
    // Standalone Evidence Engine starter package (not app compile)
    "pairfi-evidence-engine-starter/**",
  ]),
]);

export default eslintConfig;
