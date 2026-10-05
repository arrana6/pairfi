import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConnectedAgentControls } from "@/components/agents/definitions/connected-agent-controls";
import { UserAgentDetail } from "@/components/agents/definitions/user-agent-detail";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { getMyAgentDetail } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Agent",
  description: "Review a PairFi agent, its instructions, schedule, and recorded activity.",
};

export default async function MyAgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ownerId = await readAgentOwnerId();
  if (!ownerId) notFound();
  const detail = await getMyAgentDetail(await getAgentDefinitionStore(), ownerId, id);
  if (!detail) notFound();
  return <UserAgentDetail detail={detail} controls={<ConnectedAgentControls id={detail.id} enabled={detail.enabled} />} />;
}
