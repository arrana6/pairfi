import type { Metadata } from "next";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { createAgentAction } from "@/lib/agents/definitions/actions";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { AGENT_TEMPLATES, getTemplate } from "@/lib/agents/definitions/templates";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Create Agent",
  description: "Create a DEXOMO agent from a template, instructions, filters, and a schedule preset. This does not submit a transaction.",
};

function templateFromQuery(value: string | string[] | undefined) {
  const id = typeof value === "string" ? AGENT_TEMPLATES.find((template) => template.id === value)?.id : undefined;
  if (!id) return undefined;
  const template = getTemplate(id);
  return {
    templateId: id,
    name: template.title,
    instructions: template.instructions,
    strategy: template.strategyConfig,
    schedulePreset: template.schedulePreset,
  };
}

export default async function CreateAgentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!await readAgentOwnerId()) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Create Agent</h1>
        <PersonalAccess
          title="Create Agent"
          body="Sign in to create an agent. Saving an agent does not submit a transaction."
        >
          <p className="text-sm text-muted-foreground">Sign in to create an agent.</p>
        </PersonalAccess>
      </div>
    );
  }
  const initial = templateFromQuery((await searchParams).template);
  return (
    <PersonalAccess
      title="Create Agent"
      body="Sign in to create an agent. Saving an agent does not submit a transaction."
    >
      <CreateAgentFlow submit={createAgentAction} initial={initial} />
    </PersonalAccess>
  );
}
