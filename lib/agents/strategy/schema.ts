import { z } from "zod";
import { INTEL_WINDOWS } from "@/lib/intel/constants";
import {
  ASSET_TYPES,
  EXECUTION_ASSET_CATEGORIES,
  EXECUTION_WINDOWS,
  PAIR_AVAILABILITY_VALUES,
  PAIRFI_MARKET_VALUES,
  SIGNAL_TYPES,
  type CompiledStrategy,
  type SignalType,
} from "@/lib/agents/strategy/types";

const signalSchema = z.enum(SIGNAL_TYPES);
const assetSchema = z.enum(ASSET_TYPES);

const weightShape = Object.fromEntries(SIGNAL_TYPES.map((signal) => [signal, z.number().positive().max(100).optional()])) as Record<
  SignalType,
  z.ZodOptional<z.ZodNumber>
>;

const researchAddress = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const researchSchema = z
  .object({
    marketKey: z.string().min(1).max(220),
    baseToken: researchAddress,
    quoteToken: researchAddress,
    assetSide: z.enum(["base", "quote"]),
    window: z.enum(INTEL_WINDOWS),
  })
  .strict();

export const compiledStrategySchema = z
  .object({
    universe: z.literal("ROBINHOOD_CHAIN"),
    assetTypes: z.array(assetSchema).min(1).max(ASSET_TYPES.length),
    assetCategory: z.enum(EXECUTION_ASSET_CATEGORIES),
    scope: z
      .object({
        chainId: z.number().int().positive(),
        venueId: z.string().min(1).max(64),
        poolId: z.string().min(1).max(128),
        asset: z.string().regex(/^0x[a-f0-9]{40}$/),
        window: z.enum(EXECUTION_WINDOWS),
        pairLabel: z.string().min(1).max(48),
        href: z.string().min(1).max(200),
        // Ask research metadata (lib/terminal/market-scope.ts MarketScope["research"]); same checks as parseMarketScope.
        research: researchSchema.optional(),
      })
      .strict()
      .superRefine((scope, ctx) => {
        if (!scope.research) return;
        if (scope.research.marketKey !== `${scope.chainId}:${scope.venueId}:${scope.poolId}`) {
          ctx.addIssue({ code: "custom", message: "Research market does not match the attached market.", path: ["research", "marketKey"] });
        }
        const side = scope.research.assetSide === "base" ? scope.research.baseToken : scope.research.quoteToken;
        if (side.toLowerCase() !== scope.asset) {
          ctx.addIssue({ code: "custom", message: "Research asset side does not match the attached asset.", path: ["research", "assetSide"] });
        }
      })
      .nullable(),
    minAgeHours: z.number().int().nonnegative().max(100_000).nullable(),
    maxAgeHours: z.number().int().positive().max(24 * 30).nullable(),
    minLiquidityUsd: z.number().nonnegative().max(1_000_000_000).nullable(),
    minVolumeUsd: z.number().nonnegative().max(1_000_000_000).nullable(),
    minVolumeGrowthPct: z.number().min(-100).max(10_000).nullable(),
    minHolderGrowthPct: z.number().min(-100).max(10_000).nullable(),
    requireWalletAccumulation: z.boolean(),
    pairAvailability: z.enum(PAIR_AVAILABILITY_VALUES),
    pairFiMarket: z.enum(PAIRFI_MARKET_VALUES),
    confidenceThreshold: z.number().int().min(0).max(100),
    signals: z.array(signalSchema).min(1).max(SIGNAL_TYPES.length),
    weights: z.object(weightShape).strict(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const unique = new Set(value.signals);
    if (unique.size !== value.signals.length) {
      ctx.addIssue({ code: "custom", message: "Signals must be unique.", path: ["signals"] });
    }
    for (const signal of value.signals) {
      if (value.weights[signal] == null) {
        ctx.addIssue({ code: "custom", message: `Missing weight for ${signal}.`, path: ["weights", signal] });
      }
    }
  });

export function validateCompiledStrategy(input: unknown): { ok: true; strategy: CompiledStrategy } | { ok: false; reason: string } {
  const parsed = compiledStrategySchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    return { ok: false, reason: `${path}${issue?.message ?? "Strategy config is invalid."}` };
  }
  return { ok: true, strategy: parsed.data };
}
