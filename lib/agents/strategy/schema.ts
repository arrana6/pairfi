import { z } from "zod";
import { ASSET_TYPES, SIGNAL_TYPES, type CompiledStrategy, type SignalType } from "@/lib/agents/strategy/types";

const signalSchema = z.enum(SIGNAL_TYPES);
const assetSchema = z.enum(ASSET_TYPES);

const weightShape = Object.fromEntries(SIGNAL_TYPES.map((signal) => [signal, z.number().positive().max(100).optional()])) as Record<
  SignalType,
  z.ZodOptional<z.ZodNumber>
>;

export const compiledStrategySchema = z
  .object({
    universe: z.literal("ROBINHOOD_CHAIN"),
    assetTypes: z.array(assetSchema).min(1).max(ASSET_TYPES.length),
    maxAgeHours: z.number().int().positive().max(24 * 30).nullable(),
    minLiquidityUsd: z.number().nonnegative().max(1_000_000_000).nullable(),
    minVolumeUsd: z.number().nonnegative().max(1_000_000_000).nullable(),
    minVolumeGrowthPct: z.number().min(-100).max(10_000).nullable(),
    minHolderGrowthPct: z.number().min(-100).max(10_000).nullable(),
    requireWalletAccumulation: z.boolean(),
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
