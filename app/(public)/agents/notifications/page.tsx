import type { Metadata } from "next";
import { NotificationsInbox } from "@/components/terminal/notifications-inbox";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { agentsDatabase } from "@/lib/agents/db";
import {
  feedbackActivityId,
  inboxSuggestionPairs,
  indexLogicVersions,
  indexOwnerFeedback,
  type FeedbackLogicVersion,
  type OwnerFeedback,
} from "@/lib/agents/feedback";
import { loadMyAgentCards, loadOwnerNotifications } from "@/lib/agents/live/application-proxy";
import { marketHrefFromIdentity } from "@/lib/terminal/market-ref";
import { readBackendNotifications } from "@/lib/terminal/notifications";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Notifications",
  description: "In-app notifications for DEXOMO agents. Email delivery is prepared and no provider is configured.",
};

export default async function NotificationsPage() {
  const ownerId = await readAgentOwnerId();
  const loaded = ownerId ? await loadInbox(ownerId) : { items: [], unavailable: false, feedbackByAgent: {} };
  if (!ownerId) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
        <PersonalAccess
          title="Notifications"
          body="Sign in to read notifications saved for your account. Email delivery is not configured."
        >
          <NotificationsInbox items={loaded.items} unavailable={loaded.unavailable} feedbackByAgent={loaded.feedbackByAgent} />
        </PersonalAccess>
      </div>
    );
  }
  return (
    <PersonalAccess ownerId={ownerId}
      title="Notifications"
      body="Sign in to read notifications saved for your account. Email delivery is not configured."
    >
      <NotificationsInbox items={loaded.items} unavailable={loaded.unavailable} feedbackByAgent={loaded.feedbackByAgent} />
    </PersonalAccess>
  );
}

async function loadInbox(ownerId: string) {
  const host = await agentRequestHost();
  try {
    const [agents, records] = await Promise.all([
      loadMyAgentCards(ownerId, host),
      loadOwnerNotifications(ownerId, host),
    ]);
    const context = await loadInboxSignalContext(ownerId, records);
    return {
      unavailable: false,
      feedbackByAgent: context.feedbackByAgent,
      items: readBackendNotifications(records, agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        marketHref: agent.marketHref,
      })), context.logicVersions, context.marketHrefBySuggestion),
    };
  } catch {
    return { items: [], unavailable: true, feedbackByAgent: {} };
  }
}

async function loadInboxSignalContext(ownerId: string, records: readonly unknown[]): Promise<{
  logicVersions: Map<string, FeedbackLogicVersion | null> | undefined;
  feedbackByAgent: Record<string, OwnerFeedback>;
  marketHrefBySuggestion: Map<string, string | null>;
}> {
  const pairs = inboxSuggestionPairs(records);
  if (pairs.length === 0) {
    return { logicVersions: new Map(), feedbackByAgent: {}, marketHrefBySuggestion: new Map() };
  }
  try {
    const db = agentsDatabase();
    const agentIds = [...new Set(pairs.map((pair) => pair.agentId))];
    const ownedRows = await db.agentDefinition.findMany({
      where: { ownerId, id: { in: agentIds } },
      select: { id: true },
    });
    const owned = new Set(ownedRows.map((row) => row.id));
    const ownedPairs = pairs.filter((pair) => owned.has(pair.agentId));
    const suggestionIds = [...new Set(ownedPairs.map((pair) => pair.suggestionId))];
    const [suggestions, activities] = await Promise.all([
      suggestionIds.length === 0 ? [] : db.agentSuggestion.findMany({
        where: { id: { in: suggestionIds } },
        select: { id: true, definitionId: true, signalData: true, pairId: true, baseToken: true },
      }),
      owned.size === 0 ? [] : db.agentActivity.findMany({
        where: { id: { in: [...owned].map((id) => feedbackActivityId(id)) } },
        select: { agentId: true, metadata: true, payload: true },
      }),
    ]);
    const logicVersions = indexLogicVersions(ownedPairs, suggestions);
    for (const pair of pairs) {
      if (!owned.has(pair.agentId)) logicVersions.set(pair.suggestionId, null);
    }
    const marketHrefBySuggestion = new Map<string, string | null>();
    for (const suggestion of suggestions) {
      const evidence = suggestion.signalData && typeof suggestion.signalData === "object" && !Array.isArray(suggestion.signalData)
        ? suggestion.signalData as Record<string, unknown>
        : null;
      const marketKey = evidence && typeof evidence.marketKey === "string" ? evidence.marketKey : null;
      marketHrefBySuggestion.set(
        suggestion.id,
        marketHrefFromIdentity({
          pairId: suggestion.pairId,
          marketKey,
          baseToken: suggestion.baseToken,
        }),
      );
    }
    return {
      logicVersions,
      feedbackByAgent: indexOwnerFeedback([...owned], activities),
      marketHrefBySuggestion,
    };
  } catch {
    return { logicVersions: undefined, feedbackByAgent: {}, marketHrefBySuggestion: new Map() };
  }
}
