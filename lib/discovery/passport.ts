/**
 * Pair Passport — factual market identity + market intelligence.
 * No risk scores. No invented metrics. External metadata is untrusted.
 */

import { getAddress } from "viem";
import { BLOCKSCOUT_EXPLORER } from "@/lib/data/config";
import { formatPlain, parsePlain, subPlain, divPlain } from "@/lib/decimal-plain";
import {
  CLASSIFICATION,
  MARKET_STATUS,
  METADATA_STATUS,
  NATIVE_ETH_ADDRESS,
  ROBINHOOD_V2_VENUE,
  ROBINHOOD_V4_VENUE,
  USDG_ADDRESS,
  WETH_ADDRESS,
} from "./constants";
import { isPoolId, normalizeDiscoveryAddress } from "./identity";
import { displayName, displaySymbol, sanitizeTokenString } from "./metadata";
import type {
  DiscoveryAssetRecord,
  DiscoveryClassification,
  DiscoveryMarketRecord,
  DiscoveryVenueRecord,
} from "./types";

export const PASSPORT_NEW_MARKET_MS = 7 * 24 * 60 * 60 * 1000;
export const ROBINHOOD_CHAIN_NAME = "Robinhood Chain Mainnet";

export const SOURCE_VERIFICATION = {
  VERIFIED: "Verified source",
  UNVERIFIED: "Unverified source",
  UNKNOWN: "Unknown",
} as const;

export type SourceVerificationLabel = (typeof SOURCE_VERIFICATION)[keyof typeof SOURCE_VERIFICATION];

export const UNAVAILABLE = {
  INSUFFICIENT: "Insufficient data",
  NOT_INDEXED: "Unavailable",
  NO_TRADES: "No trade history yet.",
  NO_OHLCV: "No indexed OHLCV yet.",
  NO_LIQUIDITY: "Liquidity not indexed",
  NO_USD: "USD not available for this quote",
  NO_PRICE_CHANGE: "24h price change not available",
  NO_UNIQUE_TRADERS: "Unique traders not indexed",
} as const;

export const PASSPORT_FUTURE_ENRICHMENT = [
  "holderCount",
  "topHolderConcentration",
  "creatorHoldings",
] as const;

export type PassportFutureField = (typeof PASSPORT_FUTURE_ENRICHMENT)[number];

export const VENUE_CLASSIFICATION_LABEL: Record<DiscoveryClassification, string> = {
  PAIRFI_NATIVE: "DEXOMO",
  UNISWAP_V4: "Uniswap V4",
  OTHER_SUPPORTED_DEX: "Other supported DEX",
};

export type PassportAssetView = {
  address: string;
  checksumAddress: string;
  normalizedAddress: string;
  name: string | null;
  symbol: string | null;
  displayName: string;
  displaySymbol: string;
  decimals: number | null;
  totalSupply: string | null;
  metadataStatus: string;
  source: string | null;
  sourceVerification: SourceVerificationLabel;
  canonical: { id: "WETH" | "USDG" | "ETH"; label: string } | null;
  firstSeenBlock: string | null;
  firstSeenAt: string | null;
};

export type PassportStatusIndicator = {
  id:
    | "source_verified"
    | "liquidity_available"
    | "market_active"
    | "pairfi_native"
    | "external_venue"
    | "new_market";
  label: string;
  present: true;
};

export type PairFiNativePassport = {
  applicable: true;
  creator: string | null;
  pairId: string | null;
  role: "primary" | "secondary" | null;
  bondingCurve: string | null;
  bondingCurveProgress: string | null;
  graduationTarget: string | null;
  graduationStatus: string | null;
  creatorFeeBps: number | null;
  protocolFeeBps: number | null;
  postGradVenue: string | null;
};

export type RelatedPassportMarket = {
  marketKey: string;
  chainId: number;
  venueId: string;
  venueName: string;
  classification: string;
  classificationLabel: string;
  pair: string;
  href: string;
  poolId: string;
  poolAddress: string | null;
  priceQuote: string | null;
  priceUsd: string | null;
  liquidity: string | null;
  liquidityUsd: string | null;
  volume24hQuote: string | null;
  volume24hUsd: string | null;
  tradeCount: number;
};

export type MarketPassport = {
  marketKey: string;
  chain: { id: number; name: string };
  identity: {
    pair: string;
    venueId: string;
    venueName: string;
    classification: DiscoveryClassification;
    classificationLabel: string;
    origin: "pairfi-native" | "external-venue";
    launchedByPairFi: boolean;
    tokenContract: string;
    quoteContract: string;
    poolId: string;
    poolAddress: string | null;
    poolIdentityKind: "poolId" | "poolAddress";
    createdBlock: string;
    createdAt: string;
    ageSeconds: number;
    feeTier: number | null;
    hooks: string | null;
    tickSpacing: number | null;
  };
  metrics: {
    priceQuote: string | null;
    priceUsd: string | null;
    priceChange24hPct: string | null;
    liquidity: string | null;
    liquidityUsd: string | null;
    volume24hQuote: string | null;
    volume24hUsd: string | null;
    tradeCount: number;
    trades24h: number | null;
    metricsCoverage: "complete" | "incomplete";
    metricsAsOf: string | null;
    buyCount: number;
    sellCount: number;
    uniqueTraders: number | null;
    chartAvailable: boolean;
    hasTrades: boolean;
    unavailable: Record<string, string>;
  };
  token: PassportAssetView;
  quote: PassportAssetView;
  statusIndicators: PassportStatusIndicator[];
  pairFi: PairFiNativePassport | null;
  relatedMarkets: RelatedPassportMarket[];
  holders: null;
  futureEnrichment: readonly PassportFutureField[];
  sourceVerificationDisclaimer: string;
  explorer: {
    token: string | null;
    quote: string | null;
    pool: string | null;
    poolCopyKind: "address" | "token" | "bytes32";
  };
};

export type MarketPassportVolume = {
  usd: string | null;
  quote: string | null;
  trades: number | null;
  complete?: boolean;
  asOf?: string;
};

export type MarketPassportInput = {
  market: DiscoveryMarketRecord;
  assets: Map<string, DiscoveryAssetRecord>;
  venues: Map<string, DiscoveryVenueRecord>;
  relatedMarkets?: DiscoveryMarketRecord[];
  volumes?: Map<string, MarketPassportVolume>;
  swaps?: Array<{ trader: string | null }>;
  uniqueTraders?: number | null;
  candleCount?: number;
  price24hAgoQuote?: string | null;
  pairFi?: PairFiNativePassport | { applicable: false } | null;
  explorerSourceVerified?: Record<string, boolean | null | undefined>;
  now?: Date;
};

export function passportText(raw: unknown, fallback = ""): string {
  return sanitizeTokenString(raw) ?? fallback;
}

export function sourceVerificationWording(input: {
  metadataStatus?: string | null;
  explorerSourceVerified?: boolean | null;
}): SourceVerificationLabel {
  if (input.explorerSourceVerified === true) return SOURCE_VERIFICATION.VERIFIED;
  if (input.explorerSourceVerified === false) return SOURCE_VERIFICATION.UNVERIFIED;
  if (input.metadataStatus === METADATA_STATUS.UNSAFE) return SOURCE_VERIFICATION.UNVERIFIED;
  return SOURCE_VERIFICATION.UNKNOWN;
}

export function venueClassificationLabel(
  classification: string,
  venueName?: string | null,
): string {
  if (classification === CLASSIFICATION.PAIRFI_NATIVE) return VENUE_CLASSIFICATION_LABEL.PAIRFI_NATIVE;
  if (classification === CLASSIFICATION.UNISWAP_V4) return VENUE_CLASSIFICATION_LABEL.UNISWAP_V4;
  if (venueName && venueName.trim()) return venueName;
  return VENUE_CLASSIFICATION_LABEL.OTHER_SUPPORTED_DEX;
}

export function chainDisplayName(chainId: number): string {
  if (chainId === 4663) return ROBINHOOD_CHAIN_NAME;
  if (chainId === 46630) return "Robinhood Chain Testnet";
  return `Chain ${chainId}`;
}

export function chainLabel(chainId: number): string {
  return `${chainDisplayName(chainId)} · ${chainId}`;
}

export function canonicalRobinhoodAsset(
  address: string | null | undefined,
): { id: "WETH" | "USDG" | "ETH"; label: string } | null {
  const normalized = normalizeDiscoveryAddress(address);
  if (!normalized) return null;
  if (normalized === USDG_ADDRESS.toLowerCase()) {
    return { id: "USDG", label: "Canonical Robinhood asset" };
  }
  if (normalized === WETH_ADDRESS.toLowerCase()) {
    return { id: "WETH", label: "Canonical Robinhood asset" };
  }
  if (normalized === NATIVE_ETH_ADDRESS.toLowerCase()) {
    return { id: "ETH", label: "Canonical Robinhood asset" };
  }
  return null;
}

export function isPairFiNativeClassification(classification: string): boolean {
  return classification === CLASSIFICATION.PAIRFI_NATIVE;
}

export function launchedByPairFi(classification: string): boolean {
  return isPairFiNativeClassification(classification);
}

export function discoveryMarketHref(chainId: number, venueId: string, poolId: string): string {
  return `/discovery/markets/${chainId}/${venueId}/${encodeURIComponent(poolId)}`;
}

export function discoveryPassportHref(chainId: number, venueId: string, poolId: string): string {
  return `${discoveryMarketHref(chainId, venueId, poolId)}/passport`;
}

export function robinhoodExplorerOrigin(): string {
  return BLOCKSCOUT_EXPLORER.replace(/\/$/, "");
}

export function robinhoodExplorerUrl(kind: "tx" | "address" | "token", value: string): string | null {
  const normalized = value?.trim();
  if (!normalized) return null;
  if (kind !== "tx" && !normalizeDiscoveryAddress(normalized) && !/^0x[0-9a-fA-F]{40}$/.test(normalized)) {
    return null;
  }
  const path = kind === "tx" ? "tx" : kind === "token" ? "token" : "address";
  return `${robinhoodExplorerOrigin()}/${path}/${normalized}`;
}

export function poolCopyKind(poolId: string, poolAddress: string | null): "address" | "bytes32" {
  if (poolAddress && normalizeDiscoveryAddress(poolAddress)) return "address";
  if (isPoolId(poolId)) return "bytes32";
  if (normalizeDiscoveryAddress(poolId)) return "address";
  return "bytes32";
}

export function robinhoodPoolExplorerUrl(poolId: string, poolAddress: string | null): string | null {
  if (poolAddress && normalizeDiscoveryAddress(poolAddress)) {
    return robinhoodExplorerUrl("address", getAddress(poolAddress));
  }
  if (normalizeDiscoveryAddress(poolId) && !isPoolId(poolId)) {
    return robinhoodExplorerUrl("address", getAddress(poolId));
  }
  return null;
}

export function percentChange(from: string | null | undefined, to: string | null | undefined): string | null {
  const start = parsePlain(from);
  const end = parsePlain(to);
  if (!start || !end || start.unscaled === 0n) return null;
  const delta = subPlain(end, start);
  const ratio = divPlain(delta, start, 8);
  if (!ratio) return null;
  const hundred = parsePlain("100")!;
  const pct = {
    neg: ratio.neg !== hundred.neg && ratio.unscaled !== 0n && hundred.unscaled !== 0n,
    unscaled: ratio.unscaled * hundred.unscaled,
    scale: ratio.scale + hundred.scale,
  };
  return formatPlain(pct, { maxFrac: 4, minFrac: 0, grouping: false, stripTrailing: true });
}

export function uniqueTraderCount(swaps: Array<{ trader: string | null | undefined }>): number | null {
  if (swaps.length === 0) return 0;
  const ids = new Set<string>();
  for (const s of swaps) {
    const t = s.trader?.trim().toLowerCase();
    if (t && t !== "0x" && t !== "0x0000000000000000000000000000000000000000") ids.add(t);
  }
  if (ids.size === 0) return null;
  return ids.size;
}

export function isPositiveAmount(value: string | null | undefined): boolean {
  const d = parsePlain(value);
  return Boolean(d && !d.neg && d.unscaled > 0n);
}

export function metricUnavailableReason(
  value: string | number | null | undefined,
  reason: string,
): string | undefined {
  if (value == null || value === "") return reason;
  return undefined;
}

function checksum(address: string): string {
  try {
    return getAddress(address);
  } catch {
    return address;
  }
}

function fallbackAsset(
  id: string,
  chainId: number,
): DiscoveryAssetRecord {
  const address = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
  return {
    id,
    chainId,
    address,
    normalizedAddress: address.toLowerCase(),
    name: null,
    symbol: null,
    decimals: null,
    totalSupply: null,
    firstSeenBlock: 0n,
    firstSeenAt: new Date(0),
    source: "unknown",
    metadataStatus: METADATA_STATUS.FAILED,
    metadataError: "missing",
  };
}

export function passportAssetView(
  asset: DiscoveryAssetRecord,
  explorerSourceVerified?: boolean | null,
): PassportAssetView {
  const name = passportText(asset.name) || null;
  const symbol = passportText(asset.symbol) || null;
  const safe = {
    ...asset,
    name,
    symbol,
    normalizedAddress: asset.normalizedAddress,
  };
  return {
    address: asset.address,
    checksumAddress: checksum(asset.address),
    normalizedAddress: asset.normalizedAddress,
    name,
    symbol,
    displayName: displayName(safe),
    displaySymbol: displaySymbol(safe),
    decimals: asset.decimals,
    totalSupply: asset.totalSupply,
    metadataStatus: asset.metadataStatus,
    source: asset.source,
    sourceVerification: sourceVerificationWording({
      metadataStatus: asset.metadataStatus,
      explorerSourceVerified,
    }),
    canonical: canonicalRobinhoodAsset(asset.normalizedAddress),
    firstSeenBlock: asset.firstSeenBlock?.toString() ?? null,
    firstSeenAt: asset.firstSeenAt ? asset.firstSeenAt.toISOString() : null,
  };
}

function pairLabel(base: PassportAssetView, quote: PassportAssetView): string {
  return `${base.displaySymbol}/${quote.displaySymbol}`;
}

function liquidityAvailable(liquidity: string | null, liquidityUsd: string | null): boolean {
  return isPositiveAmount(liquidityUsd) || isPositiveAmount(liquidity);
}

export function passportStatusIndicators(input: {
  classification: string;
  status: string;
  liquidity: string | null;
  liquidityUsd: string | null;
  createdAt: Date;
  sourceVerification: SourceVerificationLabel;
  now?: Date;
}): PassportStatusIndicator[] {
  const now = input.now ?? new Date();
  const out: PassportStatusIndicator[] = [];
  if (input.sourceVerification === SOURCE_VERIFICATION.VERIFIED) {
    out.push({ id: "source_verified", label: "Source verified ✓", present: true });
  }
  if (liquidityAvailable(input.liquidity, input.liquidityUsd)) {
    out.push({ id: "liquidity_available", label: "Liquidity available ✓", present: true });
  }
  if (input.status === MARKET_STATUS.ACTIVE) {
    out.push({ id: "market_active", label: "Market active ✓", present: true });
  }
  if (isPairFiNativeClassification(input.classification)) {
    out.push({ id: "pairfi_native", label: "DEXOMO-native", present: true });
  } else {
    out.push({ id: "external_venue", label: "External venue", present: true });
  }
  if (now.getTime() - input.createdAt.getTime() <= PASSPORT_NEW_MARKET_MS) {
    out.push({ id: "new_market", label: "New market", present: true });
  }
  return out;
}

function relatedRow(
  market: DiscoveryMarketRecord,
  assets: Map<string, DiscoveryAssetRecord>,
  venues: Map<string, DiscoveryVenueRecord>,
  volumes: Map<string, MarketPassportVolume> | undefined,
  explorerSourceVerified: Record<string, boolean | null | undefined> | undefined,
): RelatedPassportMarket {
  const base = passportAssetView(
    assets.get(market.baseAssetId) ?? fallbackAsset(market.baseAssetId, market.chainId),
    explorerSourceVerified?.[assets.get(market.baseAssetId)?.normalizedAddress ?? ""],
  );
  const quote = passportAssetView(
    assets.get(market.quoteAssetId) ?? fallbackAsset(market.quoteAssetId, market.chainId),
    explorerSourceVerified?.[assets.get(market.quoteAssetId)?.normalizedAddress ?? ""],
  );
  const venue = venues.get(market.venueRowId);
  const vol = volumes?.get(market.id);
  const classificationLabel = venueClassificationLabel(market.classification, venue?.name ?? market.venueId);
  return {
    marketKey: market.marketKey,
    chainId: market.chainId,
    venueId: market.venueId,
    venueName: venue?.name ?? classificationLabel,
    classification: market.classification,
    classificationLabel,
    pair: pairLabel(base, quote),
    href: discoveryMarketHref(market.chainId, market.venueId, market.poolId),
    poolId: market.poolId,
    poolAddress: market.poolAddress,
    priceQuote: market.priceQuote,
    priceUsd: market.priceUsd,
    liquidity: market.liquidity,
    liquidityUsd: market.liquidityUsd,
    volume24hQuote: vol?.quote ?? null,
    volume24hUsd: vol?.usd ?? null,
    tradeCount: market.tradeCount,
  };
}

export function assertNoPassportScores(value: object): void {
  const banned = ["riskScore", "safetyScore", "trustScore", "risk_score", "safety_score"];
  const keys = Object.keys(value);
  for (const k of banned) {
    if (keys.includes(k)) throw new Error(`Pair Passport must not include ${k}`);
  }
}

export function buildMarketPassport(input: MarketPassportInput): MarketPassport {
  const now = input.now ?? new Date();
  const market = input.market;
  const baseRecord = input.assets.get(market.baseAssetId) ?? fallbackAsset(market.baseAssetId, market.chainId);
  const quoteRecord = input.assets.get(market.quoteAssetId) ?? fallbackAsset(market.quoteAssetId, market.chainId);
  const verified = input.explorerSourceVerified ?? {};
  const token = passportAssetView(baseRecord, verified[baseRecord.normalizedAddress]);
  const quote = passportAssetView(quoteRecord, verified[quoteRecord.normalizedAddress]);
  const venue = input.venues.get(market.venueRowId);
  const venueName = venue?.name ?? venueClassificationLabel(market.classification, market.venueId);
  const classification = market.classification;
  const classificationLabel = venueClassificationLabel(classification, venueName);
  const native = isPairFiNativeClassification(classification);
  const vol = input.volumes?.get(market.id);
  const unique =
    input.uniqueTraders !== undefined ? input.uniqueTraders : uniqueTraderCount(input.swaps ?? []);
  const candleCount = input.candleCount ?? 0;
  const hasTrades = market.tradeCount > 0;
  const chartAvailable = candleCount > 0;
  const priceChange24hPct = percentChange(input.price24hAgoQuote ?? null, market.priceQuote);
  const unavailable: Record<string, string> = {};
  if (market.priceQuote == null && market.priceUsd == null) unavailable.price = UNAVAILABLE.INSUFFICIENT;
  if (market.liquidity == null && market.liquidityUsd == null) unavailable.liquidity = UNAVAILABLE.NO_LIQUIDITY;
  if (vol?.usd == null && market.priceUsd == null) {
    if (vol?.quote == null && !hasTrades) unavailable.volume = hasTrades ? UNAVAILABLE.INSUFFICIENT : UNAVAILABLE.NO_TRADES;
  }
  if (!hasTrades) unavailable.trades = UNAVAILABLE.NO_TRADES;
  if (unique == null && hasTrades) unavailable.uniqueTraders = UNAVAILABLE.NO_UNIQUE_TRADERS;
  if (priceChange24hPct == null) unavailable.priceChange24h = UNAVAILABLE.NO_PRICE_CHANGE;
  if (!chartAvailable) unavailable.chart = hasTrades ? UNAVAILABLE.NO_OHLCV : UNAVAILABLE.NO_TRADES;

  const pairFi =
    native && input.pairFi && input.pairFi.applicable !== false
      ? input.pairFi
      : native
        ? {
            applicable: true as const,
            creator: null,
            pairId: market.poolId,
            role: null,
            bondingCurve: null,
            bondingCurveProgress: null,
            graduationTarget: null,
            graduationStatus: null,
            creatorFeeBps: null,
            protocolFeeBps: null,
            postGradVenue: null,
          }
        : null;

  const related = (input.relatedMarkets ?? [])
    .filter((m) => m.marketKey !== market.marketKey)
    .map((m) => relatedRow(m, input.assets, input.venues, input.volumes, verified));

  const copyKind = poolCopyKind(market.poolId, market.poolAddress);
  const passport: MarketPassport = {
    marketKey: market.marketKey,
    chain: { id: market.chainId, name: chainDisplayName(market.chainId) },
    identity: {
      pair: pairLabel(token, quote),
      venueId: market.venueId,
      venueName,
      classification,
      classificationLabel,
      origin: native ? "pairfi-native" : "external-venue",
      launchedByPairFi: native,
      tokenContract: token.checksumAddress,
      quoteContract: quote.checksumAddress,
      poolId: market.poolId,
      poolAddress: market.poolAddress,
      poolIdentityKind: copyKind === "address" ? "poolAddress" : "poolId",
      createdBlock: market.createdBlock.toString(),
      createdAt: market.createdAt.toISOString(),
      ageSeconds: Math.max(0, Math.floor((now.getTime() - market.createdAt.getTime()) / 1000)),
      feeTier: market.feeTier,
      hooks: market.hooks,
      tickSpacing: market.tickSpacing,
    },
    metrics: {
      priceQuote: market.priceQuote,
      priceUsd: market.priceUsd,
      priceChange24hPct,
      liquidity: market.liquidity,
      liquidityUsd: market.liquidityUsd,
      volume24hQuote: vol?.quote ?? null,
      volume24hUsd: vol?.usd ?? null,
      tradeCount: market.tradeCount,
      trades24h: vol?.trades ?? null,
      metricsCoverage: vol?.complete ? "complete" : "incomplete",
      metricsAsOf: vol?.asOf ?? null,
      buyCount: market.buyCount,
      sellCount: market.sellCount,
      uniqueTraders: unique,
      chartAvailable,
      hasTrades,
      unavailable,
    },
    token,
    quote,
    statusIndicators: passportStatusIndicators({
      classification,
      status: market.status,
      liquidity: market.liquidity,
      liquidityUsd: market.liquidityUsd,
      createdAt: market.createdAt,
      sourceVerification: token.sourceVerification,
      now,
    }),
    pairFi,
    relatedMarkets: related,
    holders: null,
    futureEnrichment: PASSPORT_FUTURE_ENRICHMENT,
    sourceVerificationDisclaimer: "Verified source does not mean this token is safe.",
    explorer: {
      token: robinhoodExplorerUrl("token", token.checksumAddress),
      quote: robinhoodExplorerUrl("token", quote.checksumAddress),
      pool: robinhoodPoolExplorerUrl(market.poolId, market.poolAddress),
      poolCopyKind: copyKind,
    },
  };
  assertNoPassportScores(passport);
  return passport;
}

export const CANONICAL_ROBINHOOD_ADDRESSES = {
  weth: WETH_ADDRESS,
  usdg: USDG_ADDRESS,
  v4PoolManager: ROBINHOOD_V4_VENUE.poolManager,
  v2Factory: ROBINHOOD_V2_VENUE.factory,
} as const;
