/** Public product identity. Internal ids, env names, and venue keys stay PairFi. */

export const BRAND_NAME = "DEXOMO";

/** Browser title. Do not repeat this sentence inside terminal panels. */
export const BRAND_TITLE = "DEXOMO — Discover, Analyze & Act with AI Agents";

/** Homepage headline. Act means research, monitoring, and contextual agents, not trading. */
export const BRAND_HEADLINE = "Discover, Analyze & Act with AI Agents";

export const BRAND_TAGLINE =
  "Your agentic terminal for onchain market discovery, AI-powered research and intelligent monitoring.";

export const BRAND_DESCRIPTION =
  "Discover onchain markets, analyze tokens with AI-powered research, and use contextual agents for market intelligence and monitoring.";

/** Monochrome edition field. Matches --background, #07090D. */
export const BRAND_THEME_COLOR = "#07090D";

/**
 * Planned hostnames only. Do not use these as metadataBase, fetch origins,
 * auth callbacks, redirects, or DNS until the domain is owned and configured.
 */
export const PLANNED_DEXOMO_HOSTS = {
  publicApp: "dexomo.io",
  websiteAlias: "www.dexomo.io",
  discoveryApi: "discovery.dexomo.io",
} as const;
