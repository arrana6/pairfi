import { isAgentAddress, normalizeAgentAddress } from "@/lib/agents/live/types";

/** Read-only context passed from Pair Scout or Pair Builder into the existing DYOR report. */
export type DyorContext = {
  baseToken: string | null;
  quoteAsset: string | null;
  pairId: string | null;
  proposalId: string | null;
};

export const DYOR_MODE = "read-only" as const;

export function dyorContextFromQuery(query: Record<string, string | string[] | undefined>): DyorContext {
  return {
    baseToken: oneAddress(query.baseToken),
    quoteAsset: oneAddress(query.quoteAsset),
    pairId: one(query.pairId),
    proposalId: one(query.proposalId),
  };
}

export function dyorHref(context: Partial<DyorContext>): string {
  const params = new URLSearchParams();
  if (context.baseToken) params.set("baseToken", context.baseToken);
  if (context.quoteAsset) params.set("quoteAsset", context.quoteAsset);
  if (context.pairId) params.set("pairId", context.pairId);
  if (context.proposalId) params.set("proposalId", context.proposalId);
  const query = params.toString();
  return query ? `/agents/dyor?${query}` : "/agents/dyor";
}

export function dyorMissingContext(context: DyorContext): string | null {
  if (!context.baseToken) return "Token contract address is missing. DYOR will not invent a report.";
  return null;
}

function one(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

function oneAddress(value: string | string[] | undefined): string | null {
  const raw = one(value);
  if (!raw || !isAgentAddress(raw)) return null;
  return normalizeAgentAddress(raw);
}
