import type { Metadata } from "next";
import { CreateAgentFlow } from "@/components/agents/definitions/create-agent-flow";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { createAgentAction } from "@/lib/agents/definitions/actions";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { newLaunchFilterCreateSeed, resolveProductTemplateId } from "@/lib/agents/new-launch-filter";
import { poolWatcherCreateSeed } from "@/lib/agents/pool-watcher";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Create Agent",
  description: "Create a PairFi agent from a template, instructions, filters, and a schedule preset. This does not submit a transaction.",
};

function one(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export default async function CreateAgentPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ownerId = await readAgentOwnerId();
  const params = (await searchParams) ?? {};
  const templateRaw = one(params.template);
  const templateId = resolveProductTemplateId(templateRaw);
  const marketKey = one(params.marketKey);
  const asset = one(params.asset);
  const quote = one(params.quote);
  const pairLabel = one(params.pair);
  const seed = newLaunchFilterCreateSeed({
    requested: templateRaw,
    templateId,
    marketKey,
    asset,
    quote,
    pairLabel,
  }) ?? poolWatcherCreateSeed({
    requested: templateRaw,
    templateId,
    marketKey,
    asset,
    quote,
    pairLabel,
    window: one(params.window),
  });
  const initial = seed
    ? { templateId: seed.templateId, name: seed.name, instructions: seed.instructions }
    : templateId
      ? { templateId }
      : undefined;
  const notice = seed?.notice ?? (marketKey
    ? "This Discovery market key was carried into create, but it was not attached as a saved scope. Choose New Launch Filter or Pool Watcher (with asset, quote, pair, and window where required) to store the market on the agent. Other templates stay unscoped and will not invent an attachment."
    : null);

  if (!ownerId) {
    return (
      <PersonalAccess
        ownerId={ownerId}
        title="Create Agent"
        body="Sign in to create an agent. Saving an agent does not submit a transaction."
      >
        <p className="text-sm text-muted-foreground">Sign in to create an agent.</p>
      </PersonalAccess>
    );
  }
  return (
    <PersonalAccess
      ownerId={ownerId}
      title="Create Agent"
      body="Sign in to create an agent. Saving an agent does not submit a transaction."
    >
      <CreateAgentFlow submit={createAgentAction} initial={initial} initialStep={templateId ? 2 : 1} notice={notice} />
    </PersonalAccess>
  );
}
