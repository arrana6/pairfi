import { existsSync } from "node:fs";
import { join } from "node:path";

/** Foundry artifacts that `pnpm abi:sync` must resolve. Missing any of these is a hard error. */
export const REQUIRED_ABI_CONTRACTS = [
  "PairFiFactory",
  "AssetRegistry",
  "PairRegistry",
  "BondingCurve",
  "LiquidityManager",
  "FeeManager",
  "TreasuryManager",
  "EmergencyManager",
  "ProtocolAccessManager",
  "OracleAdapter",
  "TokenFactory",
  "PairFiToken",
  "MockERC20",
  "MockUniswapV2Router",
  "MockUniswapV2Pair",
  "MockAggregatorV3",
  "V4LiquidityManager",
] as const;

export function resolveAbiArtifact(name: string, cwd = process.cwd()): string {
  const file = join(cwd, "contracts", "out", `${name}.sol`, `${name}.json`);
  if (existsSync(file)) return file;
  const alt = join(cwd, "contracts", "out", "MockUniswapV2.sol", `${name}.json`);
  if (existsSync(alt)) return alt;
  throw new Error(
    `Missing Foundry ABI artifact for ${name}. Run \`forge build\` before \`pnpm abi:sync\`. Refusing to rewrite lib/abis/index.ts.`,
  );
}

export function collectAbiArtifacts(cwd = process.cwd()): { name: string; file: string }[] {
  return REQUIRED_ABI_CONTRACTS.map((name) => ({ name, file: resolveAbiArtifact(name, cwd) }));
}
