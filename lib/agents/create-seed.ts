/**
 * Create-page query seeding for Watchers & Hunters.
 * Product aliases (pool-watcher, new-launch-filter) resolve to the existing engines.
 * A market is attached only when the query carries a valid Discovery identity.
 * Nothing is stored as a substitute attachment, and this module does not scan.
 */
import { getTemplate } from "@/lib/agents/definitions/templates";
import type { SchedulePresetId } from "@/lib/agents/definitions/schedule";
import { placeholderStrategyCompiler, type StrategyConfig } from "@/lib/agents/definitions/strategy";
import type { TemplateId } from "@/lib/agents/definitions/types";
import { newLaunchFilterCreateSeed, resolveProductTemplateId } from "@/lib/agents/new-launch-filter";
import { poolWatcherCreateSeed } from "@/lib/agents/pool-watcher";
import { DISCOVERY_CHAIN_ID, discoveryMarketHref, isDiscoveryMarketRef, parseMarketKey } from "@/lib/terminal/market-ref";
import { isAssetAddress, isScopeWindow, marketScope, parseMarketScope, withMarketScope } from "@/lib/terminal/market-scope";

export type CreateQuery = Record<string, string | string[] | undefined>;

export type CreateAgentSeed = {
  templateId: TemplateId;
  name: string;
  instructions: string;
  strategy: StrategyConfig;
  schedulePreset: SchedulePresetId;
  notice: string | null;
};

export function queryText(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

/** Href of a market actually attached on the seed. Dropped or refused attachments stay null. */
export function attachedHrefFromCreateSeed(seed: CreateAgentSeed | undefined): string | null {
  if (!seed) return null;
  return parseMarketScope(seed.instructions)?.href ?? null;
}

/** Same fields the create page reads from the query string. */
export function seedFromCreateQuery(query: CreateQuery): CreateAgentSeed | undefined {
  const requested = queryText(query.template);
  const templateId = resolveProductTemplateId(requested);
  if (!templateId) return undefined;

  const marketKey = queryText(query.marketKey);
  const asset = queryText(query.asset);
  const quote = queryText(query.quote);
  const pairLabel = queryText(query.pair);
  const window = queryText(query.window);

  const product =
    newLaunchFilterCreateSeed({
      requested,
      templateId,
      marketKey,
      asset,
      quote,
      pairLabel,
    }) ??
    poolWatcherCreateSeed({
      requested,
      templateId,
      marketKey,
      asset,
      quote,
      pairLabel,
      window,
    });

  const template = getTemplate(templateId);
  if (product) {
    return {
      templateId: product.templateId,
      name: product.name,
      instructions: product.instructions,
      strategy: template.strategyConfig,
      schedulePreset: template.schedulePreset,
      notice: product.notice,
    };
  }

  const attached = attachHunterMarket({ templateId, marketKey, asset, quote, pairLabel, window });
  return {
    templateId,
    name: template.title,
    instructions: attached.instructions,
    strategy: template.strategyConfig,
    schedulePreset: template.schedulePreset,
    notice: attached.notice,
  };
}

function attachHunterMarket(input: {
  templateId: TemplateId;
  marketKey?: string;
  asset?: string;
  quote?: string;
  pairLabel?: string;
  window?: string;
}): { instructions: string; notice: string | null } {
  const template = getTemplate(input.templateId);
  if (!input.marketKey) return { instructions: template.instructions, notice: null };

  const window = input.window && isScopeWindow(input.window) ? input.window : "24h";
  if (
    !isAssetAddress(input.asset) ||
    !isAssetAddress(input.quote) ||
    !input.pairLabel
  ) {
    return {
      instructions: template.instructions,
      notice:
        "This market key was not attached. A Discovery market is saved only when the link includes a valid market key, asset, quote, and pair label. Nothing was stored as a substitute attachment.",
    };
  }

  const ref = parseMarketKey(input.marketKey);
  if (!ref || ref.chainId !== DISCOVERY_CHAIN_ID || !isDiscoveryMarketRef(ref)) {
    return {
      instructions: template.instructions,
      notice:
        "This market key was not attached. Only a Robinhood Chain Discovery market can be saved on the agent. Nothing was stored as a substitute attachment.",
    };
  }

  const scope = marketScope({
    chainId: ref.chainId,
    asset: input.asset,
    venueId: ref.venueId,
    poolId: ref.poolId,
    pairLabel: input.pairLabel,
    href: discoveryMarketHref(ref),
    window,
  });
  if (!scope) {
    return {
      instructions: template.instructions,
      notice:
        "This market key was not attached. The Discovery market identity was incomplete. Nothing was stored as a substitute attachment.",
    };
  }

  const instructions = withMarketScope(template.instructions, scope);
  const compilation = placeholderStrategyCompiler.compile({
    instructions,
    strategyConfig: template.strategyConfig,
  });
  if (!compilation.valid) {
    return {
      instructions: template.instructions,
      notice: `${compilation.issues[0] ?? "This market window is not executable for the selected template."} The market was not attached.`,
    };
  }

  return {
    instructions,
    notice: `${template.title} saves this Discovery market on the agent. Scanning still requires sign-in and the agents worker. This is not the browser Watchlist.`,
  };
}
