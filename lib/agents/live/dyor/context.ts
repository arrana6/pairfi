import { isAgentAddress, normalizeAgentAddress } from "@/lib/agents/live/types";

/** Read-only context passed from Pair Scout or Pair Builder into the existing DYOR report. */
export type DyorContext = {
  baseToken: string | null;
  quoteAsset: string | null;
  pairId: string | null;
  proposalId: string | null;
};

export const DYOR_MODE = "read-only" as const;

/** DYOR accepts Discovery 4663 and Native 46630 only. Other session chains read Discovery and say so. */
export function dyorResearchChain(sessionChainId: number): { chainId: 4663 | 46630; notice: string | null } {
  if (sessionChainId === 4663 || sessionChainId === 46630) return { chainId: sessionChainId, notice: null };
  return {
    chainId: 4663,
    notice: `This session is on chain ${sessionChainId}. DYOR reads Discovery chain 4663 and does not invent a report for an unsupported chain.`,
  };
}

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
