import type { Metadata } from "next";
import { NotificationsInbox } from "@/components/terminal/notifications-inbox";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentCards, loadOwnerNotifications } from "@/lib/agents/live/application-proxy";
import { readBackendNotifications } from "@/lib/terminal/notifications";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Notifications",
  description: "In-app notifications for PairFi agents. Email delivery is prepared and no provider is configured.",
};

export default async function NotificationsPage() {
  const ownerId = await readAgentOwnerId();
  const loaded = ownerId ? await loadInbox(ownerId) : { items: [], unavailable: false };
  return (
    <PersonalAccess ownerId={ownerId}
      title="Notifications"
      body="Sign in to read notifications saved for your account. Email delivery is not configured."
    >
      <NotificationsInbox items={loaded.items} unavailable={loaded.unavailable} />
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
    return {
      unavailable: false,
      items: readBackendNotifications(records, agents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        marketHref: agent.marketHref,
      }))),
    };
  } catch {
    return { items: [], unavailable: true };
  }
}
