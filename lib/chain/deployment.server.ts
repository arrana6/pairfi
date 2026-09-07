import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Address } from "viem";
import { ADDRESS_ENV_KEYS, type ProtocolAddresses } from "./addresses";

/**
 * Server-side address resolution: explicit env variables win, otherwise fall back to the Foundry
 * deployment artifact for the configured chain. Used by next.config.ts and the indexer.
 */
export function loadDeployment(chainId: number, cwd = process.cwd()): Partial<ProtocolAddresses> {
  const file = join(cwd, "contracts", "deployments", `${chainId}.json`);
  const fromFile: Record<string, string> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};

  const result: Partial<ProtocolAddresses> = {};
  for (const key of Object.keys(ADDRESS_ENV_KEYS) as (keyof ProtocolAddresses)[]) {
    const envValue = process.env[ADDRESS_ENV_KEYS[key]];
    const value = envValue && envValue.length > 0 ? envValue : fromFile[key];
    if (value) result[key] = value as Address;
  }
  return result;
}

export type TestAsset = { symbol: string; token: Address; feed: Address };

export function loadTestAssets(chainId: number, cwd = process.cwd()): TestAsset[] {
  const file = join(cwd, "contracts", "deployments", `${chainId}.test-assets.json`);
  if (!existsSync(file)) return [];
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}
