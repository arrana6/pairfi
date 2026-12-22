import type { Metadata } from "next";
import { Suspense } from "react";
import { OwnedAgentHistory } from "@/components/agents/definitions/owned-agent-history";
import { AgentResultsLoading } from "@/components/agents/definitions/user-agent-detail";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Agent",
  description: "Review a DEXOMO agent, its instructions, schedule, and recorded activity.",
};

export default async function MyAgentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const ownerId = await readAgentOwnerId();
  if (!ownerId) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Agent history</h1>
        <PersonalAccess ownerId={ownerId}
          title="Agent history"
          body="Sign in to open this agent, edit it, run it, pause it, or read its history."
        >
          <p className="text-sm text-muted-foreground">Sign in to open an agent on your account.</p>
        </PersonalAccess>
      </div>
    );
  }
  return (
    <PersonalAccess ownerId={ownerId}
      title="Agent history"
      body="Sign in to open this agent, edit it, run it, pause it, or read its history."
    >
      <Suspense fallback={<AgentResultsLoading />}>
        <OwnedAgentHistory ownerId={ownerId} id={id} suggestionRaw={firstQuery(query.suggestion)} cursor={firstQuery(query.cursor)} />
      </Suspense>
    </PersonalAccess>
  );
}

function firstQuery(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}
