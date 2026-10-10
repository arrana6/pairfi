import type { Metadata } from "next";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { createAgentAction } from "@/lib/agents/definitions/actions";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Create Agent",
  description: "Create a PairFi agent from a template, instructions, filters, and a schedule preset. This does not submit a transaction.",
};

import { readAgentOwnerId } from "@/lib/agents/definitions/owner";

export default async function CreateAgentPage() {
  if (!await readAgentOwnerId()) return <p className="p-6">Sign in to create an agent.</p>;
  return <CreateAgentFlow submit={createAgentAction} />;
}
