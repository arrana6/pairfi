import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConnectedAgentControls } from "@/components/agents/definitions/connected-agent-controls";
import { UserAgentDetail } from "@/components/agents/definitions/user-agent-detail";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentDetail } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Agent",
  description: "Review a PairFi agent, its instructions, schedule, and recorded activity.",
};

export default async function MyAgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ownerId = await readAgentOwnerId();
  if (!ownerId) notFound();
  const detail = await loadMyAgentDetail(ownerId, id, await agentRequestHost());
  if (!detail) notFound();
  return <UserAgentDetail detail={detail} controls={<ConnectedAgentControls id={detail.id} enabled={detail.enabled} running={detail.running} />} />;
}
