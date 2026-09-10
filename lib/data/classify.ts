import type { AssetType } from "@/lib/api/types";

const STABLES = new Set(["USDG", "USDC", "USDT", "DAI", "USD", "USDB", "PYUSD", "RLUSD"]);
const CRYPTO = new Set(["WETH", "ETH", "WBTC", "BTC", "SOL", "WSTETH", "WEETH", "ARB", "OP"]);
const COMMODITY = new Set(["XAU", "GOLD", "XAG", "SILVER", "OIL", "WTI"]);
const TECH = ["NVDA", "AMD", "MSFT", "GOOGL", "GOOG", "META", "TSLA", "PLTR", "AAPL", "AMZN", "NFLX", "INTC", "AVGO", "CRM", "ORCL"];
const ENERGY = ["XOM", "CVX", "OIL", "URA", "XLE"];
const AI = ["NVDA", "AMD", "PLTR", "MSFT", "GOOGL", "META", "TNVDA"];

export const NARRATIVE_DEFS = [
  { slug: "ai", name: "AI", description: "Tokens and Stock Tokens tied to AI and semiconductor exposure." },
  { slug: "gold", name: "Gold", description: "Markets quoted in gold and precious-metal RWAs." },
  { slug: "crypto", name: "Crypto", description: "Markets quoted in ETH, BTC and other crypto majors." },
  { slug: "inflation", name: "Inflation", description: "Hard-asset and stablecoin quoted markets." },
  { slug: "technology", name: "Technology", description: "Markets quoted in technology Stock Tokens." },
  { slug: "sports", name: "Sports", description: "Fan-token and sports-related markets." },
  { slug: "politics", name: "Politics", description: "Political and prediction-adjacent markets." },
  { slug: "energy", name: "Energy", description: "Markets quoted in energy and commodity assets." },
] as const;

export function classifyAssetType(input: {
  symbol: string;
  name: string;
  categories?: string[];
}): AssetType {
  const symbol = input.symbol.toUpperCase();
  const name = input.name.toLowerCase();
  const cats = (input.categories ?? []).join(" ").toLowerCase();
  if (STABLES.has(symbol) || (name.includes("usd") && name.includes("dollar"))) return "STABLECOIN";
  if (cats.includes("tokenized") || cats.includes("stock") || name.includes("robinhood token") || name.includes("tokenized")) {
    if (cats.includes("etf") || name.includes("etf")) return "ETF";
    return "STOCK_TOKEN";
  }
  if (COMMODITY.has(input.symbol.toUpperCase()) || name.includes("gold") || cats.includes("commodity")) return "COMMODITY";
  if (CRYPTO.has(input.symbol.toUpperCase()) || name.includes("wrapped ether") || name === "weth") return "CRYPTO";
  if (cats.includes("rwa") || name.includes("real world")) return "RWA";
  if (cats.includes("fan")) return "FAN_TOKEN";
  if (/^[A-Z]{1,5}$/.test(input.symbol) && (name.includes("inc") || name.includes("corp") || name.includes("stock"))) return "STOCK_TOKEN";
  return "CRYPTO";
}

export function classifyNarratives(input: { baseSymbol: string; quoteSymbol: string; baseName: string; quoteName: string; quoteType: AssetType; baseType: AssetType }): string[] {
  const tags = new Set<string>();
  const q = input.quoteSymbol.toUpperCase();
  const b = input.baseSymbol.toUpperCase();
  const blob = `${input.baseName} ${input.quoteName} ${b} ${q}`.toLowerCase();
  if (input.quoteType === "CRYPTO" || CRYPTO.has(q)) tags.add("crypto");
  if (input.quoteType === "COMMODITY" || q.includes("GOLD") || q.includes("XAU") || blob.includes("gold")) tags.add("gold");
  if (input.quoteType === "STABLECOIN" || STABLES.has(q)) tags.add("inflation");
  if (input.quoteType === "STOCK_TOKEN" || input.quoteType === "ETF" || input.baseType === "STOCK_TOKEN" || input.baseType === "ETF") tags.add("technology");
  if ([...TECH, ...AI].some((s) => q.includes(s) || b.includes(s))) tags.add("ai");
  if (ENERGY.some((s) => q.includes(s) || b.includes(s) || blob.includes("energy"))) tags.add("energy");
  if (blob.includes("sport") || blob.includes("fan token") || input.quoteType === "FAN_TOKEN") tags.add("sports");
  if (blob.includes("politic") || blob.includes("trump") || blob.includes("election")) tags.add("politics");
  return [...tags];
}

export function isStableSymbol(symbol: string): boolean {
  return STABLES.has(symbol.toUpperCase());
}
