import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { updateAgentAction } from "@/lib/agents/definitions/actions";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadAgentEditor } from "@/lib/agents/live/application-proxy";
import { agentsPersistenceNotice } from "@/lib/agents/scanner-capability";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Edit Agent",
  description: "Update a DEXOMO agent. Saving changes does not submit a transaction.",
};

export default async function EditAgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ownerId = await readAgentOwnerId();
  if (!ownerId) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Edit Agent</h1>
        <PersonalAccess ownerId={ownerId} title="Edit Agent" body="Sign in to edit this agent. Saving changes does not submit a transaction.">
          <p className="text-sm text-muted-foreground">Sign in to edit an agent on your account.</p>
        </PersonalAccess>
      </div>
    );
  }
  const editor = await loadAgentEditor(ownerId, id, await agentRequestHost());
  if (!editor) notFound();
  return (
    <PersonalAccess ownerId={ownerId} title="Edit Agent" body="Sign in to edit this agent. Saving changes does not submit a transaction.">
    <CreateAgentFlow
      mode="edit"
      initial={{
        templateId: editor.templateId,
        name: editor.name,
        instructions: editor.instructions,
        strategy: editor.strategyConfig,
        schedulePreset: editor.schedulePreset,
        enabled: editor.enabled,
      }}
      submit={updateAgentAction.bind(null, id)}
      persistenceNotice={agentsPersistenceNotice()}
    />
    </PersonalAccess>
  );
}
