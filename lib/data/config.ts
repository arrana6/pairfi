import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";

/** Official Uniswap v2 deployments on Robinhood Chain (developers.uniswap.org). */
export const UNISWAP_V2_FACTORY = "0x8bcEaA40B9AcdfAedF85AdF4FF01F5Ad6517937f" as const;
export const UNISWAP_V2_ROUTER = "0x89e5DB8B5aA49aA85AC63f691524311AEB649eba" as const;
export const WETH_ROBINHOOD = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73" as const;
export const USDG_ROBINHOOD = "0x5fc5360d0400a0fd4f2af552add042d716f1d168" as const;

export const BLOCKSCOUT_EXPLORER = "https://robinhoodchain.blockscout.com";
export const BLOCKSCOUT_PRO_REST = "https://api.blockscout.com";
export const PUBLIC_RH_RPC = "https://rpc.mainnet.chain.robinhood.com";
export const GECKOTERMINAL_API = "https://api.geckoterminal.com/api/v2";
export const COINGECKO_API = "https://api.coingecko.com/api/v3";
export const COINGECKO_PRO_API = "https://pro-api.coingecko.com/api/v3";
export const CMC_PRO_API = "https://pro-api.coinmarketcap.com";
export const CMC_PUBLIC_API = "https://pro-api.coinmarketcap.com/public-api";

export const GT_NETWORK = "robinhood";
export const CG_ASSET_PLATFORM = "robinhood";
export const CMC_PLATFORM_CHAIN_ID = 4663;

export function liveChainId(): number {
  const raw = Number(process.env.ROBINHOOD_CHAIN_ID ?? ROBINHOOD_CHAIN_ID);
  if (raw === ROBINHOOD_CHAIN_ID || raw === ROBINHOOD_TESTNET_CHAIN_ID) return raw;
  return ROBINHOOD_CHAIN_ID;
}

export function liveRpcUrl(): string {
  return process.env.PAIRFI_LIVE_RPC_URL || process.env.INDEXER_RPC_URL_LIVE || PUBLIC_RH_RPC;
}

export function liveExplorerUrl(): string {
  return (process.env.PAIRFI_LIVE_EXPLORER_URL || BLOCKSCOUT_EXPLORER).replace(/\/$/, "");
}

export function blockscoutApiKey(): string | undefined {
  const k = process.env.BLOCKSCOUT_API_KEY?.trim();
  return k || undefined;
}

export function cmcApiKey(): string | undefined {
  const k = process.env.CMC_API_KEY?.trim();
  return k || undefined;
}

export function coingeckoApiKey(): string | undefined {
  const k = process.env.COINGECKO_API_KEY?.trim();
  return k || undefined;
}

export function liveExplorerPath(kind: "tx" | "address" | "token", value: string): string {
  const path = kind === "tx" ? "tx" : kind === "token" ? "token" : "address";
  return `${liveExplorerUrl()}/${path}/${value}`;
}
