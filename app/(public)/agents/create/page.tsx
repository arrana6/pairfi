import type { Metadata } from "next";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { seedFromCreateQuery } from "@/lib/agents/create-seed";
import { createAgentAction } from "@/lib/agents/definitions/actions";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Create Agent",
  description: "Create a DEXOMO agent from a template, instructions, filters, and a schedule preset. This does not submit a transaction.",
};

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
  const query = await searchParams;
  const seed = seedFromCreateQuery({
    template: query.template,
    marketKey: query.marketKey,
    asset: query.asset,
    quote: query.quote,
    pair: query.pair,
    window: query.window,
  });
  return (
    <PersonalAccess
      title="Create Agent"
      body="Sign in to create an agent. Saving an agent does not submit a transaction."
    >
      <CreateAgentFlow
        submit={createAgentAction}
        notice={seed?.notice ?? null}
        initial={
          seed
            ? {
                templateId: seed.templateId,
                name: seed.name,
                instructions: seed.instructions,
                strategy: seed.strategy,
                schedulePreset: seed.schedulePreset,
              }
            : undefined
        }
      />
    </PersonalAccess>
  );
}
