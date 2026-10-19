import { ProposalDetailClient } from "@/components/agents/live/review/proposal-detail";

export const dynamic = "force-dynamic";

export default async function AgentsReviewDetailPage({ params, searchParams }: { params: Promise<{ proposalId: string }>; searchParams: Promise<{ revision?: string }> }) {
  const { proposalId } = await params;
  const { revision } = await searchParams;
  const parsed = revision && /^\d+$/.test(revision) ? Number(revision) : null;
  return <ProposalDetailClient proposalId={decodeURIComponent(proposalId)} revision={parsed} />;
}
