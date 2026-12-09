import { postAuthorization } from "@/app/api/agents/paper/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  return postAuthorization({ ...body, slug: "autonomous-trader" });
}
