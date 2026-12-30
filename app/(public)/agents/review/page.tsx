import type { Metadata } from "next";
import { ReviewQueueClient } from "@/components/agents/live/review/review-queue";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Agent review",
  description: "Review queue for DEXOMO agent proposals. Access is rechecked on the server.",
};

export default function AgentsReviewPage() {
  return <ReviewQueueClient />;
}
