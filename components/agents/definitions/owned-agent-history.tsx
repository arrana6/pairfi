import { notFound } from "next/navigation";
import { ConnectedAgentControls } from "@/components/agents/definitions/connected-agent-controls";
import { UserAgentDetail } from "@/components/agents/definitions/user-agent-detail";
import { loadAttachedMarketSnapshot } from "@/lib/agents/attached-market-read";
import { parseResultId } from "@/lib/agents/definitions/private-results";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentDetail } from "@/lib/agents/live/application-proxy";

export async function OwnedAgentHistory({
  ownerId,
  id,
  suggestionRaw,
  cursor,
}: {
  ownerId: string;
  id: string;
  suggestionRaw: string | null;
  cursor: string | null;
}) {
  const detail = await loadMyAgentDetail(ownerId, id, await agentRequestHost(), {
    suggestionId: parseResultId(suggestionRaw),
    suggestionRequested: suggestionRaw !== null,
    cursor,
  });
  if (!detail) notFound();
  const marketSnapshot = await loadAttachedMarketSnapshot(detail.marketHref);
  return (
    <UserAgentDetail
      detail={detail}
      marketSnapshot={marketSnapshot}
      controls={<ConnectedAgentControls id={detail.id} enabled={detail.enabled} running={detail.running} />}
    />
  );
}
