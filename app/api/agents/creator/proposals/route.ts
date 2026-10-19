import { reviewRoute } from "@/lib/agents/live/review/next-route";

export const dynamic = "force-dynamic";

/** Private Agents review data. Responses are Cache-Control: no-store. */
export const GET = reviewRoute();
