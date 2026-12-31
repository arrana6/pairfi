import type { Metadata } from "next";
import { AgentsDirectory } from "@/components/agents/agents-directory";
import { ConnectedAgentControls } from "@/components/agents/definitions/connected-agent-controls";
import { MyAgentsSection } from "@/components/agents/definitions/my-agents";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentCards } from "@/lib/agents/live/application-proxy";
import { loadDiscoveryCatalogPreview } from "@/lib/agents/discovery-catalog-read";
import { agentsPersistenceNotice, reportAllScannerStatuses } from "@/lib/agents/scanner-capability";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Agentic Terminal",
  description:
    "DEXOMO Agentic Terminal: Watchers & Hunters, Pair Scout, DYOR, and Pair Builder. Create agents that observe Discovery markets with evidence. Trade Copilot and Autonomous Trader are not available in V1. Execute stays locked.",
};

export default async function AgentsPage() {
  const ownerId = await readAgentOwnerId();
  const mine = ownerId ? await loadMyAgentCards(ownerId, await agentRequestHost()) : [];
  const scanners = reportAllScannerStatuses({ signedIn: Boolean(ownerId) });
  const catalogPreview = await loadDiscoveryCatalogPreview();
  return (
    <AgentsDirectory
      scanners={scanners}
      catalogPreview={catalogPreview}
      personal={
        <PersonalAccess ownerId={ownerId}
          title="My Agents"
          body="Sign in to view your watches, edit them, run them, pause them, or open their history. Pair Scout, DYOR, and Pair Builder stay available without an account."
        >
          <MyAgentsSection
            agents={mine}
            persistenceNotice={agentsPersistenceNotice()}
            renderControls={(agent) => <ConnectedAgentControls id={agent.id} enabled={agent.enabled} running={agent.running} />}
          />
        </PersonalAccess>
      }
    />
  );
}
