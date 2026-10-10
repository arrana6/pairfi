export { buildMarketIntelligence } from "./compute";
export { INTELLIGENCE_WINDOWS } from "./types";
export type { AssetIntelligence, MarketIntelligence, IntelligenceMetric, WindowIntelligence, WhyNowEvidence } from "./types";
// Terminal and Agents use the same observation API method and normalized contract.
export { getMarketIntelligence } from "@/lib/agents/observations/index";
