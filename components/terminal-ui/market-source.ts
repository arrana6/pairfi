/**
 * Market sources: the two worlds DEXOMO keeps strictly apart on every surface.
 *
 *  - "terminal": Robinhood Chain 4663. External, read-only market terminal, owned and indexed by DEXOMO ("Discovery").
 *  - "native":   DEXOMO native on chain 46630 (launchpad, DEXOMO markets, portfolio).
 *
 * Chains never mix on one Layer 1 surface. MarketSourceSwitch is a presentational link pair kept for the
 * design-system tests. Primary chrome does not mount it: "Native 46630" is Robinhood Chain Testnet, a real
 * chain id, and not a wallet network mode. The switch never reads or writes wallet, wagmi, or chain configuration.
 *
 * Pure module: no React, no data fetching. All hrefs live here so that site-header.tsx never spells them out.
 */

/** Robinhood Chain (mainnet), external read-only market terminal. Same value as ROBINHOOD_CHAIN_ID in lib/chain/config. */
export const TERMINAL_CHAIN_ID = 4663;
/** DEXOMO native chain. Same value as ROBINHOOD_TESTNET_CHAIN_ID in lib/chain/config. */
export const NATIVE_CHAIN_ID = 46630;

/** Home of the market terminal: the original homepage. The legacy screener stays at /discovery. Typed `string` on purpose: it is a switch. */
export const TERMINAL_HOME_HREF: string = "/";
/** Home of DEXOMO native markets. */
export const NATIVE_HOME_HREF: string = "/markets";

export type MarketSource = "terminal" | "native";

export type MarketSourceOption = {
  id: MarketSource;
  chainId: number;
  /** Short segment label rendered next to the chain id. */
  label: string;
  /** One-line description (stacked menu variant and screen readers). */
  description: string;
  href: string;
};

export const MARKET_SOURCES: readonly MarketSourceOption[] = [
  {
    id: "terminal",
    chainId: TERMINAL_CHAIN_ID,
    label: "Terminal",
    description: "Robinhood Chain market data, read-only",
    href: TERMINAL_HOME_HREF,
  },
  {
    id: "native",
    chainId: NATIVE_CHAIN_ID,
    label: "Native",
    description: "DEXOMO launchpad and DEXOMO-native markets",
    href: NATIVE_HOME_HREF,
  },
];

/** Strip query/hash and a trailing slash so "/discovery/?x=1" and "/discovery" classify identically. */
function normalizePath(pathname: string | null | undefined): string {
  if (typeof pathname !== "string") return "/";
  const bare = pathname.split("#")[0].split("?")[0].trim();
  if (!bare) return "/";
  const withSlash = bare.startsWith("/") ? bare : `/${bare}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") || "/" : withSlash;
}

/**
 * Which market source a route belongs to.
 *   "terminal": "/" and "/discovery*"
 *   "native":   everything else ("/markets*", "/launch*", "/pairs*", "/tokens*", "/portfolio*", "/agents*", "/docs*", ...)
 * A missing pathname (usePathname() outside the app router) is treated as "/".
 */
export function marketSourceFor(pathname: string | null | undefined): MarketSource {
  const path = normalizePath(pathname);
  if (path === "/") return "terminal";
  if (path === "/discovery" || path.startsWith("/discovery/")) return "terminal";
  return "native";
}

/**
 * The source the page content belongs to right now.
 * "/" renders the terminal overview (HomeView) and is TERMINAL_HOME_HREF.
 * "/discovery" remains the legacy screener. Native markets stay on /markets.
 */
export function activeMarketSource(pathname: string | null | undefined): MarketSource {
  return marketSourceFor(pathname);
}

export function marketSourceOption(id: MarketSource): MarketSourceOption {
  return MARKET_SOURCES.find((option) => option.id === id) ?? MARKET_SOURCES[0];
}
