import { normalizeAgentAddress } from "@/lib/agents/live/types";

/** Deep link into the existing token-page secondary-pair screen. */
export function secondaryPairPath(input: {
  baseToken: string;
  quoteAsset: string;
  proposalId?: string | null;
}): string | null {
  const base = normalizeAgentAddress(input.baseToken);
  const quote = normalizeAgentAddress(input.quoteAsset);
  if (!base || !quote) return null;
  const params = new URLSearchParams({ quote });
  if (input.proposalId) params.set("proposal", input.proposalId);
  return `/tokens/${base}?${params.toString()}#secondary-pairs`;
}
