import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ConnectedAgentControls } from "@/components/agents/definitions/connected-agent-controls";
import { UserAgentDetail } from "@/components/agents/definitions/user-agent-detail";
import { PersonalAccess } from "@/components/terminal/personal-access";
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
  if (!ownerId) {
    return (
      <PersonalAccess ownerId={ownerId}
        title="Agent history"
        body="Sign in to open this agent, edit it, run it, pause it, or read its history."
      >
        <p className="text-sm text-muted-foreground">Sign in to open an agent on your account.</p>
      </PersonalAccess>
    );
  }
  const detail = await loadMyAgentDetail(ownerId, id, await agentRequestHost());
  if (!detail) notFound();
  return (
    <PersonalAccess ownerId={ownerId}
      title="Agent history"
      body="Sign in to open this agent, edit it, run it, pause it, or read its history."
    >
      <UserAgentDetail detail={detail} controls={<ConnectedAgentControls id={detail.id} enabled={detail.enabled} running={detail.running} />} />
    </PersonalAccess>
  );
}
