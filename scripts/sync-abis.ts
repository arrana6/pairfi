/**
 * Copies contract ABIs from the Foundry build output into lib/abis as typed TypeScript constants
 * so viem/wagmi can infer function and event types. Run after `forge build`.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const OUT = join(process.cwd(), "contracts", "out");
const DEST = join(process.cwd(), "lib", "abis");

const CONTRACTS = [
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
];

mkdirSync(DEST, { recursive: true });

const index: string[] = [];
for (const name of CONTRACTS) {
  const file = join(OUT, `${name}.sol`, `${name}.json`);
  if (!existsSync(file)) {
    // Mock contracts live in a combined file
    const alt = join(OUT, "MockUniswapV2.sol", `${name}.json`);
    if (!existsSync(alt)) {
      console.warn(`skip ${name}: artifact not found`);
      continue;
    }
    write(name, alt);
    continue;
  }
  write(name, file);
}

writeFileSync(join(DEST, "index.ts"), index.join("\n") + "\n");
console.log(`synced ${index.length} ABIs to lib/abis`);

function write(name: string, file: string) {
  const artifact = JSON.parse(readFileSync(file, "utf8"));
  const body = `export const ${name}Abi = ${JSON.stringify(artifact.abi, null, 2)} as const;\n`;
  writeFileSync(join(DEST, `${name}.ts`), body);
  index.push(`export { ${name}Abi } from "./${name}";`);
}
