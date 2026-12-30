import { reviewRoute } from "@/lib/agents/live/review/next-route";

export const dynamic = "force-dynamic";

/** Application workflow API. Not a transaction submission API. */
export const POST = reviewRoute();
