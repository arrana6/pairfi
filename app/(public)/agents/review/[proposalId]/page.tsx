import type { Metadata } from "next";
import { ProposalDetailClient } from "@/components/agents/live/review/proposal-detail";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Review proposal",
  description: "DEXOMO agent proposal review. Access is rechecked on the server.",
};

export default async function AgentsReviewDetailPage({ params, searchParams }: { params: Promise<{ proposalId: string }>; searchParams: Promise<{ revision?: string }> }) {
  const { proposalId } = await params;
  const { revision } = await searchParams;
  const parsed = revision && /^\d+$/.test(revision) ? Number(revision) : null;
  return <ProposalDetailClient proposalId={decodeURIComponent(proposalId)} revision={parsed} />;
}
