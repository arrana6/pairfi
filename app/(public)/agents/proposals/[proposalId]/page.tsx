import type { Metadata } from "next";
import { ProposalDetailClient } from "@/components/agents/live/review/proposal-detail";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Agent proposal",
  description: "DEXOMO agent proposal detail. A URL is never authorization.",
};

/** Owner and verified-creator proposal detail. Access is rechecked on the server; a URL is never authorization. */
export default async function AgentProposalPage({ params, searchParams }: { params: Promise<{ proposalId: string }>; searchParams: Promise<{ revision?: string }> }) {
  const { proposalId } = await params;
  const { revision } = await searchParams;
  const parsed = revision && /^\d+$/.test(revision) ? Number(revision) : null;
  return <main className="mx-auto max-w-4xl p-4"><ProposalDetailClient proposalId={decodeURIComponent(proposalId)} revision={parsed} /></main>;
}
