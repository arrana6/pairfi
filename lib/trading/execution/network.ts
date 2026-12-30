/**
 * Fail-closed network validation. Wallet chain, configured chain, and address
 * book must all agree. A matching chain ID with the wrong contracts is rejected.
 */
import { getAddress, type Address } from "viem";
import {
  MAINNET_OFFICIAL_V2,
  TESTNET_PAIRFI_ADDRESSES,
  TESTNET_V3_VENUE,
  chainTradingConfig,
  isSupportedTradingChain,
  venueRouter,
  type TradingVenueId,
} from "@/lib/trading/chains";

export const NETWORK_REASON = {
  CHAIN_UNSUPPORTED: "CHAIN_UNSUPPORTED",
  WALLET_CHAIN_MISMATCH: "WALLET_CHAIN_MISMATCH",
  ADDRESS_CHAIN_MISMATCH: "ADDRESS_CHAIN_MISMATCH",
  MAINNET_ARTIFACT_MISSING: "MAINNET_ARTIFACT_MISSING",
  TESTNET_FIXTURE_ON_MAINNET: "TESTNET_FIXTURE_ON_MAINNET",
  VENUE_UNSUPPORTED: "VENUE_UNSUPPORTED",
} as const;

export type NetworkReasonCode = (typeof NETWORK_REASON)[keyof typeof NETWORK_REASON];

export type NetworkValidation = {
  ok: boolean;
  reasons: { code: NetworkReasonCode; message: string }[];
};

function push(reasons: NetworkValidation["reasons"], code: NetworkReasonCode, message: string) {
  if (!reasons.some((item) => item.code === code)) reasons.push({ code, message });
}

export function validateTradingNetwork(input: {
  chainId: number;
  walletChainId?: number | null;
  venueId?: TradingVenueId | null;
  router?: Address | null;
  usingTestnetFixture?: boolean;
}): NetworkValidation {
  const reasons: NetworkValidation["reasons"] = [];
  if (!isSupportedTradingChain(input.chainId)) {
    push(reasons, NETWORK_REASON.CHAIN_UNSUPPORTED, "Trading is limited to Robinhood testnet 46630 and mainnet 4663.");
    return { ok: false, reasons };
  }

  const config = chainTradingConfig(input.chainId);
  if (!config) {
    push(reasons, NETWORK_REASON.CHAIN_UNSUPPORTED, "No chain-specific trading configuration exists.");
    return { ok: false, reasons };
  }

  if (input.walletChainId == null || input.walletChainId !== input.chainId) {
    push(reasons, NETWORK_REASON.WALLET_CHAIN_MISMATCH, "The wallet is not on the required trading chain.");
  }

  if (input.chainId === 4663 && config.pairfiFactoryKind === "UNDEPLOYED" && input.venueId === "pairfi-native") {
    push(reasons, NETWORK_REASON.MAINNET_ARTIFACT_MISSING, "PairFi is not deployed on Robinhood mainnet.");
  }

  if (input.venueId && !["pairfi-native", "pairfi-test-v2", "uniswap-v2", "uniswap-v3", "uniswap-v4"].includes(input.venueId)) {
    push(reasons, NETWORK_REASON.VENUE_UNSUPPORTED, "This venue is not supported on the selected chain.");
  }

  if (input.venueId === "uniswap-v2" && input.chainId !== 4663) {
    push(reasons, NETWORK_REASON.VENUE_UNSUPPORTED, "Official Uniswap V2 is a mainnet venue.");
  }
  if (input.venueId === "uniswap-v4" && input.chainId !== 4663) {
    push(reasons, NETWORK_REASON.VENUE_UNSUPPORTED, "Uniswap V4 execution is configured only for mainnet 4663.");
  }
  if ((input.venueId === "pairfi-native" || input.venueId === "pairfi-test-v2" || input.venueId === "uniswap-v3") && input.chainId !== 46630) {
    push(reasons, NETWORK_REASON.VENUE_UNSUPPORTED, "This venue is configured only for Robinhood testnet.");
  }

  if (input.router) {
    const router = getAddress(input.router);
    const expected = input.venueId ? venueRouter(input.chainId, input.venueId) : null;
    if (expected && router.toLowerCase() !== expected.toLowerCase()) {
      push(reasons, NETWORK_REASON.ADDRESS_CHAIN_MISMATCH, "The router does not belong to the selected venue and chain.");
    }
    if (input.chainId === 46630) {
      const allowed = new Set<string>([
        TESTNET_PAIRFI_ADDRESSES.uniswapRouter.toLowerCase(),
        TESTNET_V3_VENUE.router.toLowerCase(),
      ]);
      if (!allowed.has(router.toLowerCase()) || router.toLowerCase() === MAINNET_OFFICIAL_V2.router.toLowerCase()) {
        push(reasons, NETWORK_REASON.ADDRESS_CHAIN_MISMATCH, "The router does not belong to Robinhood testnet.");
      }
    }
    if (input.chainId === 4663) {
      const allowed = new Set<string>([MAINNET_OFFICIAL_V2.router.toLowerCase()]);
      if (config.v4) allowed.add(config.v4.universalRouter.toLowerCase());
      if (
        !allowed.has(router.toLowerCase()) ||
        router.toLowerCase() === TESTNET_PAIRFI_ADDRESSES.uniswapRouter.toLowerCase() ||
        router.toLowerCase() === TESTNET_V3_VENUE.router.toLowerCase()
      ) {
        push(reasons, NETWORK_REASON.ADDRESS_CHAIN_MISMATCH, "The router does not belong to Robinhood mainnet.");
      }
    }
  }

  if (input.usingTestnetFixture && input.chainId === 4663) {
    push(reasons, NETWORK_REASON.TESTNET_FIXTURE_ON_MAINNET, "Testnet fixtures cannot authorize mainnet trading.");
  }

  return { ok: reasons.length === 0, reasons };
}
