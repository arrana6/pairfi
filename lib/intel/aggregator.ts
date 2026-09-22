import { AVAILABILITY, CHANGE_WINDOWS, INTEL_CACHE_TTL, SOURCE_TYPE, type ChangeWindowId, type IntelWindowId } from "./constants";
import { cached, cacheKey } from "@/lib/data/cache";
import { EvidenceBag } from "./evidence";
import { parseWindowId } from "./math";
import { buildMarketActivity } from "./onchain/activity";
import { buildRecentChanges } from "./onchain/changes";
import { buildDeveloperActivity } from "./onchain/developer";
import { buildTokenIdentity } from "./onchain/identity";
import { buildLiquidityActivity } from "./onchain/liquidity";
import { buildMarketSummary } from "./onchain/markets";
import { buildSupplyActivity } from "./onchain/supply";
import { buildWalletActivity } from "./onchain/wallets";
import { buildPhase2Intelligence } from "./phase2/intelligence";
import { lookupExternalSources, type ExternalLookupSet } from "./providers";
import type { ProviderResult } from "./providers/types";
import type { DataAvailability, DyorBundle, DyorReport, ExternalPresence, ExternalPresenceEntry } from "./types";

export type BuildDyorInput = {
  bundle: DyorBundle;
  window?: IntelWindowId | string;
  marketKey?: string | null;
  externals?: ExternalLookupSet;
};

export function buildDyorReport(input: BuildDyorInput): DyorReport {
  const windowId = parseWindowId(input.window);
  const evidence = new EvidenceBag();
  const externals = input.externals;
  const verification =
    externals?.blockscout.data?.verified === true
      ? { status: "verified" as const, url: externals.blockscout.url }
      : externals?.blockscout.data?.verified === false
        ? { status: "unverified" as const, url: externals.blockscout.url }
        : { status: "not_available" as const };

  const tokenIdentity = buildTokenIdentity(input.bundle, evidence, verification);
  const marketSummary = buildMarketSummary(input.bundle, evidence, windowId);
  const marketActivity = buildMarketActivity(input.bundle, evidence, windowId, input.marketKey);
  const walletActivity = buildWalletActivity(input.bundle, evidence, windowId);
  const supplyActivity = buildSupplyActivity(input.bundle, evidence, walletActivity);
  const explorerCreator = externals?.blockscout.data?.creator
    ? { address: externals.blockscout.data.creator, url: externals.blockscout.url ?? null }
    : null;
  const developerActivity = buildDeveloperActivity(input.bundle, evidence, windowId, explorerCreator);
  const liquidityActivity = buildLiquidityActivity(input.bundle, evidence, windowId);

  const phase2 = buildPhase2Intelligence(input.bundle, evidence, windowId, walletActivity);
  const walletsByWindow: Partial<Record<ChangeWindowId, typeof walletActivity>> = {};
  const developerByWindow: Partial<Record<ChangeWindowId, typeof developerActivity>> = {};
  for (const w of CHANGE_WINDOWS) {
    walletsByWindow[w] = w === windowId ? walletActivity : buildWalletActivity(input.bundle, evidence, w);
    developerByWindow[w] = w === windowId ? developerActivity : buildDeveloperActivity(input.bundle, evidence, w, explorerCreator);
  }
  const recentChanges = buildRecentChanges(input.bundle, evidence, walletsByWindow, developerByWindow, phase2.changesByWindow);
  const externalPresence = buildExternalPresence(input.bundle, evidence, externals);

  return {
    chainId: input.bundle.chainId,
    tokenAddress: input.bundle.tokenAddress.toLowerCase(),
    generatedAt: input.bundle.now.toISOString(),
    window: windowId,
    tokenIdentity,
    marketSummary,
    marketActivity,
    walletActivity,
    supplyActivity,
    developerActivity,
    liquidityActivity,
    transferActivity: phase2.transferActivity,
    holderIntelligence: phase2.holderIntelligence,
    flowClassifications: phase2.flowClassifications,
    supplyFlow: phase2.supplyFlow,
    externalPresence,
    recentChanges,
    evidence: evidence.all(),
    dataAvailability: {
      tokenIdentity: tokenIdentity.availability,
      markets: marketSummary.availability,
      marketActivity: marketActivity.availability,
      walletActivity: walletActivity.availability,
      supplyActivity: supplyActivity.availability,
      holderConcentration: supplyActivity.holderConcentration,
      developerActivity: developerActivity.availability,
      liquidityActivity: liquidityActivity.availability,
      recentChanges: recentChanges.availability,
      transferActivity: phase2.transferActivity.availability,
      holderIntelligence: phase2.holderIntelligence.availability,
      supplyFlow: phase2.supplyFlow.availability,
      externalPresence: {
        blockscout: externalPresence.blockscout.availability,
        coingecko: externalPresence.coingecko.availability,
        coinmarketcap: externalPresence.coinmarketcap.availability,
        x: externalPresence.x.availability,
        website: externalPresence.website.availability,
        github: externalPresence.github.availability,
      },
    } satisfies DataAvailability,
  };
}

export async function gatherDyorReport(input: {
  bundle: DyorBundle;
  window?: IntelWindowId | string;
  marketKey?: string | null;
  fetchImpl?: typeof fetch;
  enableNetwork?: boolean;
  cache?: boolean;
}): Promise<DyorReport> {
  const windowId = parseWindowId(input.window);
  const run = async () => {
    const externals = await lookupExternalSources({
      chainId: input.bundle.chainId,
      tokenAddress: input.bundle.tokenAddress,
      metadata: input.bundle.pairFiMetadata,
      fetchImpl: input.fetchImpl,
      enableNetwork: input.enableNetwork,
    });
    return buildDyorReport({
      bundle: input.bundle,
      window: windowId,
      marketKey: input.marketKey,
      externals,
    });
  };
  if (input.cache === false) return run();
  return cached(
    cacheKey(["intel", "dyor", input.bundle.chainId, input.bundle.tokenAddress, windowId, input.marketKey ?? "", input.enableNetwork !== false]),
    INTEL_CACHE_TTL.reportHotMs,
    run,
  );
}

function buildExternalPresence(bundle: DyorBundle, evidence: EvidenceBag, externals?: ExternalLookupSet): ExternalPresence {
  const empty = (provider: string): ExternalPresenceEntry => ({
    provider,
    status: "UNAVAILABLE",
    availability: AVAILABILITY.UNAVAILABLE,
    reason: "Provider was not queried.",
    evidenceIds: [],
  });
  if (!externals) {
    return {
      blockscout: empty("blockscout"),
      coingecko: empty("coingecko"),
      coinmarketcap: empty("coinmarketcap"),
      x: empty("x"),
      website: empty("website"),
      github: empty("github"),
    };
  }
  return {
    blockscout: toEntry(bundle, evidence, externals.blockscout, SOURCE_TYPE.BLOCKSCOUT),
    coingecko: toEntry(bundle, evidence, externals.coingecko, SOURCE_TYPE.COINGECKO),
    coinmarketcap: toEntry(bundle, evidence, externals.coinmarketcap, SOURCE_TYPE.COINMARKETCAP),
    x: toEntry(bundle, evidence, externals.x, SOURCE_TYPE.X),
    website: toEntry(bundle, evidence, externals.website, SOURCE_TYPE.PROJECT_WEBSITE),
    github: toEntry(bundle, evidence, externals.github, SOURCE_TYPE.GITHUB),
  };
}

function toEntry(
  bundle: DyorBundle,
  evidence: EvidenceBag,
  result: ProviderResult<unknown>,
  sourceType: (typeof SOURCE_TYPE)[keyof typeof SOURCE_TYPE],
): ExternalPresenceEntry {
  const ev = evidence.indexFact({
    sourceType,
    chainId: bundle.chainId,
    tokenAddress: bundle.tokenAddress,
    url: result.url ?? null,
    title: result.title ?? result.provider,
    rawFact: result.reason ?? `${result.provider} status=${result.status}`,
    structuredFact: {
      status: result.status,
      availability: result.availability,
      provenance: result.provenance ?? null,
      data: result.data ?? null,
    },
  });
  return {
    provider: result.provider,
    status: result.status,
    availability: result.availability,
    reason: result.reason,
    url: result.url ?? null,
    title: result.title ?? null,
    provenance: result.provenance ?? null,
    evidenceIds: [ev.id],
  };
}
