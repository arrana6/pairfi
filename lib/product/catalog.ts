/**
 * Frontend discovery catalog.
 *
 * Registry types match the existing AssetType union / Asset Registry.
 * Narrative themes are product metadata — not on-chain assets and not new
 * Solidity enums. Illustrative pairs are labeled examples only.
 */

export const BRAND = {
  name: "PAIRFI",
  line: "ANY ASSET. ANY PAIR. ANY MARKET.",
  thesis: "THE MARKET STARTS WITH THE PAIR.",
} as const;

export type RegistryCategoryId = "CRYPTO" | "STABLECOIN" | "STOCK_TOKEN" | "ETF" | "COMMODITY" | "RWA" | "FAN_TOKEN" | "OTHER";

export type DiscoveryKind = "registry" | "theme";

export type DiscoveryCategory = {
  id: string;
  label: string;
  kind: DiscoveryKind;
  href: string;
  blurb: string;
  registryType?: RegistryCategoryId;
  narrativeSlug?: string;
};

/** Quote-asset types already supported by the product model / Asset Registry. */
export const REGISTRY_CATEGORIES: DiscoveryCategory[] = [
  { id: "CRYPTO", label: "Crypto", kind: "registry", href: "/markets?type=CRYPTO", blurb: "Markets quoted in verified crypto assets.", registryType: "CRYPTO" },
  { id: "STABLECOIN", label: "Stablecoins", kind: "registry", href: "/markets?type=STABLECOIN", blurb: "Markets quoted in registered stablecoins.", registryType: "STABLECOIN" },
  { id: "STOCK_TOKEN", label: "Stock Tokens", kind: "registry", href: "/markets?type=STOCK_TOKEN", blurb: "Markets quoted in third-party Stock Tokens.", registryType: "STOCK_TOKEN" },
  { id: "COMMODITY", label: "Commodities", kind: "registry", href: "/markets?type=COMMODITY", blurb: "Markets quoted in commodity tokens.", registryType: "COMMODITY" },
  { id: "ETF", label: "ETFs", kind: "registry", href: "/markets?type=ETF", blurb: "Markets quoted in tokenized ETF exposure.", registryType: "ETF" },
  { id: "RWA", label: "RWAs", kind: "registry", href: "/markets?type=RWA", blurb: "Markets quoted in other real-world assets.", registryType: "RWA" },
  { id: "FAN_TOKEN", label: "Fan Tokens", kind: "registry", href: "/markets?type=FAN_TOKEN", blurb: "Markets quoted in registered fan tokens.", registryType: "FAN_TOKEN" },
  { id: "OTHER", label: "Other", kind: "registry", href: "/markets?type=OTHER", blurb: "Registered quote assets outside the named types.", registryType: "OTHER" },
];

/**
 * Theme rails for discovery. Slugs that already exist in the indexer/live
 * classifier reuse those APIs. Frontend-only slugs render empty until tagged.
 */
export const THEME_NARRATIVES: DiscoveryCategory[] = [
  { id: "ai", label: "AI", kind: "theme", href: "/narratives/ai", blurb: "Markets around AI and semiconductor exposure.", narrativeSlug: "ai" },
  { id: "memes", label: "Memes", kind: "theme", href: "/narratives/memes", blurb: "Meme-adjacent markets. A theme, not a registry asset.", narrativeSlug: "memes" },
  { id: "politics", label: "Politics", kind: "theme", href: "/narratives/politics", blurb: "Political and prediction-adjacent markets.", narrativeSlug: "politics" },
  { id: "technology", label: "Tech", kind: "theme", href: "/narratives/technology", blurb: "Markets quoted in technology Stock Tokens.", narrativeSlug: "technology" },
  { id: "macro", label: "Macro", kind: "theme", href: "/narratives/inflation", blurb: "Hard-asset and stablecoin-quoted markets.", narrativeSlug: "inflation" },
  { id: "gold", label: "Gold", kind: "theme", href: "/narratives/gold", blurb: "Markets quoted in gold and precious-metal RWAs.", narrativeSlug: "gold" },
  { id: "crypto", label: "Crypto", kind: "theme", href: "/narratives/crypto", blurb: "Markets quoted in ETH, BTC and other crypto majors.", narrativeSlug: "crypto" },
  { id: "rwas", label: "RWAs", kind: "theme", href: "/markets?type=RWA", blurb: "Real-world asset quotes from the registry.", narrativeSlug: "rwas" },
  { id: "sports", label: "Sports", kind: "theme", href: "/narratives/sports", blurb: "Fan-token and sports-related markets.", narrativeSlug: "sports" },
];

/** Combined category strip used on Markets, Home, and Categories. */
export const DISCOVERY_CATEGORIES: DiscoveryCategory[] = [
  ...REGISTRY_CATEGORIES.filter((c) => c.id !== "FAN_TOKEN" && c.id !== "OTHER"),
  ...THEME_NARRATIVES.filter((t) => ["memes", "ai", "politics", "sports"].includes(t.id)),
  REGISTRY_CATEGORIES.find((c) => c.id === "OTHER")!,
];

export type MarketBoardId = "all" | "trending" | "new" | "performers" | "launched" | "curve" | "graduated";

export type MarketBoard = {
  id: MarketBoardId;
  label: string;
  description: string;
  sort?: string;
  status?: string;
  recentDays?: number;
};

export const MARKET_BOARDS: MarketBoard[] = [
  { id: "all", label: "All markets", description: "Full catalog with the current filters." },
  { id: "trending", label: "Trending", description: "Ranked by activity, liquidity and relative performance.", sort: "trending" },
  { id: "new", label: "New pairs", description: "Newest markets by created time.", sort: "new" },
  { id: "performers", label: "Top performers", description: "Highest token 24h return in the current catalog.", sort: "gainers" },
  { id: "launched", label: "Recently launched", description: "Markets created in the last seven days.", sort: "new", recentDays: 7 },
  { id: "curve", label: "Bonding-curve", description: "Markets still on the bonding curve.", sort: "trending", status: "ACTIVE_CURVE" },
  { id: "graduated", label: "Graduated", description: "Markets that have graduated to external liquidity.", sort: "volume", status: "GRADUATED" },
];

export function boardById(id: string | undefined): MarketBoard {
  return MARKET_BOARDS.find((b) => b.id === id) ?? MARKET_BOARDS[0];
}

/** Conceptual pair structures for product education. Not live markets. */
export const ILLUSTRATIVE_PAIRS = [
  { base: "MEME", quote: "BTC", note: "Meme token quoted in bitcoin" },
  { base: "PEPE", quote: "ETH", note: "Meme token quoted in ether" },
  { base: "AI", quote: "USDC", note: "AI token quoted in a stablecoin" },
  { base: "TRUMP", quote: "GOLD", note: "Politics token quoted in gold" },
  { base: "AI", quote: "NVDA", note: "AI token quoted in a Stock Token" },
  { base: "MEME", quote: "SOL", note: "Meme token quoted in solana" },
] as const;

/**
 * Formula preview numbers. These are not a live pair and must stay labeled
 * as an example so they are never mixed into market lists.
 */
export const RELATIVE_FORMULA_PREVIEW = {
  label: "Formula preview",
  disclaimer: "Illustrative numbers for the PairFi identity. Not a live market and not indexed data.",
  token: { symbol: "PEPE", returnPct: 42.8 },
  quote: { symbol: "NVDA", returnPct: 8.4 },
  relativePct: 34.4,
} as const;

export const LAUNCH_FLOW = [
  { id: "token", label: "Create Token", detail: "Name, symbol and display metadata." },
  { id: "quote", label: "Choose Quote Asset", detail: "Pick a verified Asset Registry quote." },
  { id: "configure", label: "Configure Launch", detail: "Standard curve parameters." },
  { id: "preview", label: "Preview Pair", detail: "Review TOKEN / QUOTE before signing." },
  { id: "launch", label: "Launch", detail: "One on-chain factory transaction." },
] as const;

export const SEARCH_HINTS = ["token name", "token symbol", "quote asset", "pair", "contract address", "V4 pool ID", "creator"] as const;

export const RECENT_LAUNCH_MS = 7 * 24 * 60 * 60 * 1000;

export function isRecentlyLaunched(createdAt: string, now = Date.now(), windowMs = RECENT_LAUNCH_MS): boolean {
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return false;
  return now - t <= windowMs;
}
