import type { Metadata } from "next";
import { AgentsDirectory } from "@/components/agents/agents-directory";
import { ConnectedAgentControls } from "@/components/agents/definitions/connected-agent-controls";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentCards } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Agents",
  description:
    "Build agents that watch Robinhood Chain. Pair Scout, DYOR Agent, and Pair Builder stay live. Trade Copilot and Autonomous Trader are not available in V1.",
};

export default async function AgentsPage() {
  const ownerId = await readAgentOwnerId();
  const mine = ownerId ? await loadMyAgentCards(ownerId, await agentRequestHost()) : [];
  return (
    <AgentsDirectory
      mine={mine}
      renderControls={(agent) => <ConnectedAgentControls id={agent.id} enabled={agent.enabled} running={agent.running} />}
    />
  );
}
