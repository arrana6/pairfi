/**
 * Copies contract ABIs from the Foundry build output into lib/abis as typed TypeScript constants
 * so viem/wagmi can infer function and event types. Run after `forge build`.
 *
 * Refuses to rewrite lib/abis when a required artifact (including V4LiquidityManager) is missing.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { collectAbiArtifacts } from "./abi-artifacts";

const DEST = join(process.cwd(), "lib", "abis");

mkdirSync(DEST, { recursive: true });

const artifacts = collectAbiArtifacts();
const index: string[] = [];
for (const { name, file } of artifacts) {
  write(name, file);
}

const extra = [
  `export { UniversalRouterAbi } from "./UniversalRouter";`,
  `export { V4QuoterAbi } from "./V4Quoter";`,
  `export { Permit2Abi } from "./Permit2";`,
  `export { PoolManagerAbi } from "./PoolManager";`,
];
writeFileSync(join(DEST, "index.ts"), [...index, ...extra].join("\n") + "\n");
console.log(`synced ${index.length} ABIs to lib/abis`);

function write(name: string, file: string) {
  const artifact = JSON.parse(readFileSync(file, "utf8"));
  const body = `export const ${name}Abi = ${JSON.stringify(artifact.abi, null, 2)} as const;\n`;
  writeFileSync(join(DEST, `${name}.ts`), body);
  index.push(`export { ${name}Abi } from "./${name}";`);
}
