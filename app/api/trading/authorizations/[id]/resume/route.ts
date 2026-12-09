import { postAuthorizationAction } from "@/lib/dexomo/routes";

export const dynamic = "force-dynamic";

export function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  return ctx.params.then(({ id }) => postAuthorizationAction(id, "resume"));
}
