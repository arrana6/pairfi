import { postCopilotDecision } from "@/app/api/agents/paper/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  return postCopilotDecision(id, "approve", body.evidence);
}
