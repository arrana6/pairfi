import { reviewRoute } from "@/lib/agents/live/review/next-route";

export const dynamic = "force-dynamic";

/** Explicit owner submission into the review queue. Submission never signs or submits a transaction. */
export const POST = reviewRoute();
