import type { Address } from "viem";

export type ProtocolAddresses = {
  factory: Address;
  assetRegistry: Address;
  pairRegistry: Address;
  liquidityManager: Address;
  feeManager: Address;
  emergencyManager: Address;
  accessManager: Address;
  oracleAdapter: Address;
  treasury: Address;
  tokenFactory: Address;
  uniswapRouter: Address;
  uniswapFactory: Address;
};

export const ADDRESS_ENV_KEYS: Record<keyof ProtocolAddresses, string> = {
  factory: "NEXT_PUBLIC_FACTORY_ADDRESS",
  assetRegistry: "NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS",
  pairRegistry: "NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS",
  liquidityManager: "NEXT_PUBLIC_LIQUIDITY_MANAGER_ADDRESS",
  feeManager: "NEXT_PUBLIC_FEE_MANAGER_ADDRESS",
  emergencyManager: "NEXT_PUBLIC_EMERGENCY_MANAGER_ADDRESS",
  accessManager: "NEXT_PUBLIC_ACCESS_MANAGER_ADDRESS",
  oracleAdapter: "NEXT_PUBLIC_ORACLE_ADAPTER_ADDRESS",
  treasury: "NEXT_PUBLIC_TREASURY_ADDRESS",
  tokenFactory: "NEXT_PUBLIC_TOKEN_FACTORY_ADDRESS",
  uniswapRouter: "NEXT_PUBLIC_UNISWAP_ROUTER_ADDRESS",
  uniswapFactory: "NEXT_PUBLIC_UNISWAP_FACTORY_ADDRESS",
};

const ZERO = "0x0000000000000000000000000000000000000000" as Address;

function env(key: string): Address {
  // Explicit property access keeps Next.js static inlining working for NEXT_PUBLIC_* values.
  switch (key) {
    case "NEXT_PUBLIC_FACTORY_ADDRESS":
      return (process.env.NEXT_PUBLIC_FACTORY_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS":
      return (process.env.NEXT_PUBLIC_ASSET_REGISTRY_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS":
      return (process.env.NEXT_PUBLIC_PAIR_REGISTRY_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_LIQUIDITY_MANAGER_ADDRESS":
      return (process.env.NEXT_PUBLIC_LIQUIDITY_MANAGER_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_FEE_MANAGER_ADDRESS":
      return (process.env.NEXT_PUBLIC_FEE_MANAGER_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_EMERGENCY_MANAGER_ADDRESS":
      return (process.env.NEXT_PUBLIC_EMERGENCY_MANAGER_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_ACCESS_MANAGER_ADDRESS":
      return (process.env.NEXT_PUBLIC_ACCESS_MANAGER_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_ORACLE_ADAPTER_ADDRESS":
      return (process.env.NEXT_PUBLIC_ORACLE_ADAPTER_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_TREASURY_ADDRESS":
      return (process.env.NEXT_PUBLIC_TREASURY_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_TOKEN_FACTORY_ADDRESS":
      return (process.env.NEXT_PUBLIC_TOKEN_FACTORY_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_UNISWAP_ROUTER_ADDRESS":
      return (process.env.NEXT_PUBLIC_UNISWAP_ROUTER_ADDRESS || ZERO) as Address;
    case "NEXT_PUBLIC_UNISWAP_FACTORY_ADDRESS":
      return (process.env.NEXT_PUBLIC_UNISWAP_FACTORY_ADDRESS || ZERO) as Address;
    default:
      return ZERO;
  }
}

/** Addresses as inlined by Next.js (next.config.ts fills them from contracts/deployments when env is empty). */
export const addresses: ProtocolAddresses = Object.fromEntries(
  (Object.keys(ADDRESS_ENV_KEYS) as (keyof ProtocolAddresses)[]).map((k) => [k, env(ADDRESS_ENV_KEYS[k])]),
) as ProtocolAddresses;

export const isProtocolConfigured = addresses.factory !== ZERO && addresses.pairRegistry !== ZERO && addresses.assetRegistry !== ZERO;

export function protocolNotReadyReason(chainId: number): string | null {
  if (isProtocolConfigured) return null;
  return (
    `PairFi contracts are not configured for chain ${chainId}. ` +
    `Load real addresses from contracts/deployments/${chainId}.json (or NEXT_PUBLIC_*_ADDRESS). ` +
    `Refusing to send transactions until the factory and Asset Registry are present.`
  );
}

export { ZERO as ZERO_ADDRESS };
