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
 * Archived 46630 PairFiFactory. Live contracts/deployments/46630.json must not use this address.
 * Stale Production+Preview Vercel secrets still pinning this factory are ignored when the
 * committed artifact has moved.
 */
export const HISTORICAL_46630_FACTORY = "0x9e0b74ac246b2c085420e68e46093de605d30788";

function isHistoricalFactory(value: string | undefined): boolean {
  return (value ?? "").toLowerCase() === HISTORICAL_46630_FACTORY;
}

/**
 * Server-side address resolution. The committed deployment artifact is authoritative when present
 * so a hosted Preview cannot keep serving the archived factory via leftover env secrets.
 * Env fills only keys the artifact omits.
 */
export function loadDeployment(chainId: number, cwd = process.cwd()): Partial<ProtocolAddresses> {
  const fromFile = requireDeploymentFile(chainId, cwd);
  const fileFactory = fromFile.factory ? String(fromFile.factory).toLowerCase() : "";
  const envFactory = (process.env.NEXT_PUBLIC_FACTORY_ADDRESS ?? "").toLowerCase();
  const useFile =
    Boolean(fileFactory) && (!envFactory || envFactory !== fileFactory || isHistoricalFactory(envFactory));

  const result: Partial<ProtocolAddresses> = {};
  for (const key of Object.keys(ADDRESS_ENV_KEYS) as (keyof ProtocolAddresses)[]) {
    const fileValue = fromFile[key] ? String(fromFile[key]) : "";
    const envValue = process.env[ADDRESS_ENV_KEYS[key]];
    const value = useFile && fileValue ? fileValue : envValue && envValue.length > 0 ? envValue : fileValue;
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

  // contracts/deployments/<chainId>.json is authoritative for startBlock when present.
  if (fileBlock != null) return BigInt(fileBlock);
  if (envBlock != null && envBlock > 0n) return envBlock;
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
