/**
 * Market sources: the two worlds PairFi keeps strictly apart on every surface.
 *
 *  - "terminal": Robinhood Chain 4663. External, read-only market terminal, owned and indexed by PairFi ("Discovery").
 *  - "native":   PairFi native on chain 46630 (launchpad, PairFi markets, portfolio).
 *
 * Chains never mix on one Layer 1 surface. The selector built on this module (MarketSourceSwitch) is NAVIGATION
 * ONLY: it never reads or writes wallet, wagmi or chain configuration, and it adds no trading affordance.
 *
 * Pure module: no React, no data fetching. All hrefs live here so that site-header.tsx never spells them out.
 */

/** Robinhood Chain (mainnet), external read-only market terminal. Same value as ROBINHOOD_CHAIN_ID in lib/chain/config. */
export const TERMINAL_CHAIN_ID = 4663;
/** PairFi native chain. Same value as ROBINHOOD_TESTNET_CHAIN_ID in lib/chain/config. */
export const NATIVE_CHAIN_ID = 46630;

/** Home of the market terminal. The lead flips this to "/" at the end of the Layer 1 build. Typed `string` on purpose: it is a switch. */
export const TERMINAL_HOME_HREF: string = "/discovery";
/** Home of PairFi native markets. */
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
    description: "PairFi launchpad and PairFi-native markets",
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
 * The source the page content belongs to RIGHT NOW. Identical to marketSourceFor() except for "/":
 * "/" is the terminal only once TERMINAL_HOME_HREF is "/" (flipped when the terminal becomes the home page).
 * Until then "/" still serves the native home, and the header must not label it as chain 4663 or show the
 * terminal banner on it: the two chains never mix on one surface.
 */
export function activeMarketSource(pathname: string | null | undefined): MarketSource {
  const source = marketSourceFor(pathname);
  if (source === "terminal" && normalizePath(pathname) === "/" && TERMINAL_HOME_HREF !== "/") return "native";
  return source;
}

export function marketSourceOption(id: MarketSource): MarketSourceOption {
  return MARKET_SOURCES.find((option) => option.id === id) ?? MARKET_SOURCES[0];
}
