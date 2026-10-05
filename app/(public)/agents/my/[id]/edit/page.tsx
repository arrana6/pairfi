import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { updateAgentAction } from "@/lib/agents/definitions/actions";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { getAgentEditorState } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Edit Agent",
  description: "Update a PairFi agent. Saving changes does not submit a transaction.",
};

export default async function EditAgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ownerId = await readAgentOwnerId();
  if (!ownerId) notFound();
  const editor = await getAgentEditorState(await getAgentDefinitionStore(), ownerId, id);
  if (!editor) notFound();
  return (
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
      submit={(draft) => updateAgentAction(id, draft)}
    />
  );
}
