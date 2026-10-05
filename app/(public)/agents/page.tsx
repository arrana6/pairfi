import type { Metadata } from "next";
import { AgentsDirectory } from "@/components/agents/agents-directory";
import { ConnectedAgentControls } from "@/components/agents/definitions/connected-agent-controls";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { listMyAgentCards } from "@/lib/agents/definitions/service";
import { getAgentDefinitionStore } from "@/lib/agents/definitions/store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Agents",
  description:
    "Build agents that watch Robinhood Chain. Pair Scout, DYOR Agent, and Pair Builder stay live. Trade Copilot and Autonomous Trader are not available in V1.",
};

export default async function AgentsPage() {
  const ownerId = await readAgentOwnerId();
  const mine = ownerId ? await listMyAgentCards(await getAgentDefinitionStore(), ownerId) : [];
  return (
    <AgentsDirectory
      mine={mine}
      renderControls={(agent) => <ConnectedAgentControls id={agent.id} enabled={agent.enabled} />}
    />
  );
}
