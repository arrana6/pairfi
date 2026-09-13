import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Address } from "viem";
import { ADDRESS_ENV_KEYS, type ProtocolAddresses } from "./addresses";
import { LOCAL_CHAIN_ID, ROBINHOOD_CHAIN_ID } from "./config";

export type DeploymentFile = Partial<ProtocolAddresses> & {
  chainId?: number;
  network?: string;
  startBlock?: number;
  deployedBlock?: number;
  deployedAt?: number;
  superAdmin?: string;
  /** Optional local/fork V4 manager. Never written to 46630.json or 4663.json by this milestone. */
  v4LiquidityManager?: Address;
};

function deploymentPath(chainId: number, cwd = process.cwd()): string {
  return join(cwd, "contracts", "deployments", `${chainId}.json`);
}

export function missingDeploymentMessage(chainId: number): string {
  return (
    `Missing PairFi deployment artifact for chain ${chainId}. ` +
    `Expected contracts/deployments/${chainId}.json with real addresses deployed on that chain. ` +
    `Do not fall back to Anvil (31337). Local development remains available with NEXT_PUBLIC_CHAIN_ID=31337.`
  );
}

/** Raw Foundry artifact for a chain, or null if the file does not exist. */
export function readDeploymentFile(chainId: number, cwd = process.cwd()): DeploymentFile | null {
  const file = deploymentPath(chainId, cwd);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as DeploymentFile;
  } catch {
    return null;
  }
}

/**
 * Require a deployment artifact that actually belongs to `chainId`.
 * Local Anvil may start before the first deploy; every other chain must have a matching file.
 */
export function requireDeploymentFile(chainId: number, cwd = process.cwd()): DeploymentFile {
  if (chainId === ROBINHOOD_CHAIN_ID) {
    throw new Error("Robinhood Chain mainnet (4663) is not enabled. Use testnet 46630 or local 31337.");
  }
  const parsed = readDeploymentFile(chainId, cwd);
  if (!parsed) {
    if (chainId === LOCAL_CHAIN_ID) return { chainId };
    throw new Error(missingDeploymentMessage(chainId));
  }
  if (parsed.chainId != null && Number(parsed.chainId) !== chainId) {
    throw new Error(
      `contracts/deployments/${chainId}.json has chainId ${parsed.chainId}, expected ${chainId}. Refusing a mismatched artifact.`,
    );
  }
  return parsed;
}

/**
 * Server-side address resolution: explicit env variables win, otherwise fall back to the Foundry
 * deployment artifact for the configured chain. Used by next.config.ts and the indexer.
 */
export function loadDeployment(chainId: number, cwd = process.cwd()): Partial<ProtocolAddresses> {
  const fromFile = requireDeploymentFile(chainId, cwd);

  const result: Partial<ProtocolAddresses> = {};
  for (const key of Object.keys(ADDRESS_ENV_KEYS) as (keyof ProtocolAddresses)[]) {
    const envValue = process.env[ADDRESS_ENV_KEYS[key]];
    const value = envValue && envValue.length > 0 ? envValue : fromFile[key];
    if (value) result[key] = value as Address;
  }
  return result;
}

export function resolveIndexerStartBlock(chainId: number, cwd = process.cwd()): bigint {
  const file = readDeploymentFile(chainId, cwd);
  const fileBlock = file?.startBlock ?? file?.deployedBlock;
  const raw = process.env.INDEXER_START_BLOCK;
  const envSet = raw !== undefined && raw !== "";
  const envBlock = envSet ? BigInt(raw) : null;

  if (envBlock != null && envBlock > 0n) return envBlock;
  if (fileBlock != null) return BigInt(fileBlock);
  if (chainId === LOCAL_CHAIN_ID) return 0n;
  throw new Error(
    `INDEXER_START_BLOCK is required for chain ${chainId} (or add startBlock to contracts/deployments/${chainId}.json). Scanning from block 0 is not allowed on Robinhood Testnet.`,
  );
}

export type TestAsset = { symbol: string; token: Address; feed: Address; officialToken?: boolean; oracleKind?: string };

export function loadTestAssets(chainId: number, cwd = process.cwd()): TestAsset[] {
  const file = join(cwd, "contracts", "deployments", `${chainId}.test-assets.json`);
  if (!existsSync(file)) return [];
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}
