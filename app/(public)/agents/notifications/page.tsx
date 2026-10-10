import type { Metadata } from "next";
import { NotificationsInbox } from "@/components/terminal/notifications-inbox";
import { PersonalAccess } from "@/components/terminal/personal-access";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { agentRequestHost } from "@/lib/agents/definitions/request-host";
import { loadMyAgentCards } from "@/lib/agents/live/application-proxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Notifications",
  description: "In-app notifications for PairFi agents. Email delivery is not included.",
};

export default async function NotificationsPage() {
  const ownerId = await readAgentOwnerId();
  const agents = ownerId ? await loadMyAgentCards(ownerId, await agentRequestHost()) : [];
  return (
    <PersonalAccess
      title="Notifications"
      body="Sign in to see notifications for watches saved in this browser. PairFi does not send email from this page."
    >
      <NotificationsInbox agents={agents} />
    </PersonalAccess>
  );
}
