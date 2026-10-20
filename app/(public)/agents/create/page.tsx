import type { Metadata } from "next";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { createAgentAction } from "@/lib/agents/definitions/actions";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Create Agent",
  description: "Create a PairFi agent from a template, instructions, filters, and a schedule preset. This does not submit a transaction.",
};

export default async function CreateAgentPage() {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) {
    return (
      <PersonalAccess ownerId={ownerId}
        title="Create Agent"
        body="Sign in to create an agent. Saving an agent does not submit a transaction."
      >
        <p className="text-sm text-muted-foreground">Sign in to create an agent.</p>
      </PersonalAccess>
    );
  }
  return (
    <PersonalAccess ownerId={ownerId}
      title="Create Agent"
      body="Sign in to create an agent. Saving an agent does not submit a transaction."
    >
      <CreateAgentFlow submit={createAgentAction} />
    </PersonalAccess>
  );
}
