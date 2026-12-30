import { getAddress, type Address } from "viem";
import { ROBINHOOD_CHAIN_ID } from "@/lib/chain/config";

/**
 * Official Uniswap infrastructure on Robinhood Chain (4663).
 * These are Uniswap deployments, not DEXOMO contracts.
 * DEXOMO is not publicly deployed on 4663 yet.
 *
 * Sources (independently verified 2026-09-13):
 * - Uniswap/sdks universal-router-sdk CHAIN_CONFIGS[4663] V2_1_1
 * - Uniswap/contracts deployments/4663.md UniversalRouter
 * - Uniswap docs v4 + v3 Robinhood deployment tables
 * - Uniswap Trading API supported-chains (no UR 2.0 on 4663)
 * - Verified on-chain constructor: v4PoolManager + Permit2 + WETH9
 */
export const UNISWAP_UNIVERSAL_ROUTER_VERSION = "2.1.1" as const;
export const UNISWAP_UNIVERSAL_ROUTER_SOURCE = {
  tag: "2.1.1",
  repository: "https://github.com/Uniswap/universal-router",
  briefcaseCommit: "023196a",
  briefcaseRepo: "https://github.com/Uniswap/contracts",
} as const;

const ZERO = "0x0000000000000000000000000000000000000000" as Address;

export type UniswapV4Infrastructure = {
  chainId: typeof ROBINHOOD_CHAIN_ID;
  universalRouter: Address;
  universalRouterVersion: typeof UNISWAP_UNIVERSAL_ROUTER_VERSION;
  permit2: Address;
  poolManager: Address;
  quoter: Address;
  stateView: Address;
  weth: Address;
};

export const UNISWAP_V4_ROBINHOOD_4663: UniswapV4Infrastructure = {
  chainId: ROBINHOOD_CHAIN_ID,
  universalRouter: getAddress("0x8876789976decbfcbbbe364623c63652db8c0904"),
  universalRouterVersion: UNISWAP_UNIVERSAL_ROUTER_VERSION,
  permit2: getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3"),
  poolManager: getAddress("0x8366a39CC670B4001A1121B8F6A443A643e40951"),
  quoter: getAddress("0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94"),
  stateView: getAddress("0xF3334192D15450CdD385c8B70e03f9A6bD9E673b"),
  weth: getAddress("0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73"),
};

/** Historical leftover UR still on-chain. Not the current official 4663 router. */
export const HISTORICAL_UNIVERSAL_ROUTER_4663 = getAddress("0x06AfBA43Fd06227fA663b0DAecF536f6EaA6bf99");

export function uniswapV4Infrastructure(chainId: number): UniswapV4Infrastructure | null {
  if (chainId !== ROBINHOOD_CHAIN_ID) return null;
  return UNISWAP_V4_ROBINHOOD_4663;
}

export function isUniswapV4InfrastructureConfigured(infra: UniswapV4Infrastructure | null): boolean {
  if (!infra) return false;
  return (
    infra.universalRouter !== ZERO &&
    infra.permit2 !== ZERO &&
    infra.poolManager !== ZERO &&
    infra.quoter !== ZERO &&
    infra.weth !== ZERO
  );
}

export { ZERO as UNISWAP_ZERO_ADDRESS };
