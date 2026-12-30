import type { Metadata } from "next";
import { Suspense } from "react";
import { OwnedAgentHistory } from "@/components/agents/definitions/owned-agent-history";
import { AgentResultsLoading } from "@/components/agents/definitions/user-agent-detail";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Agent result",
  description: "Open one private agent result on your account.",
};

export default async function MyAgentResultPage({
  params,
}: {
  params: Promise<{ id: string; resultId: string }>;
}) {
  const { id, resultId } = await params;
  const ownerId = await readAgentOwnerId();
  if (!ownerId) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Agent result</h1>
        <PersonalAccess
          title="Agent history"
          body="Sign in to open this agent, edit it, run it, pause it, or read its history."
        >
          <p className="text-sm text-muted-foreground">Sign in to open an agent on your account.</p>
        </PersonalAccess>
      </div>
    );
  }
  return (
    <PersonalAccess
      title="Agent history"
      body="Sign in to open this agent, edit it, run it, pause it, or read its history."
    >
      <Suspense fallback={<AgentResultsLoading />}>
        <OwnedAgentHistory ownerId={ownerId} id={id} suggestionRaw={decodeURIComponent(resultId)} cursor={null} />
      </Suspense>
    </PersonalAccess>
  );
}
