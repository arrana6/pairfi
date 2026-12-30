import { error, json } from "@/lib/api/serialize";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { publicStorageError } from "@/lib/intelligence/evidence/database";
import { evaluateStoredRule, investigationStore } from "@/lib/intelligence/evidence/service";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return error("Sign in required.", 401);
  const text = await req.text();
  if (text.length > 4_096) return error("Request is too large", 413);
  let body: { investigationId?: unknown };
  try {
    body = JSON.parse(text) as { investigationId?: unknown };
  } catch {
    return error("Invalid monitoring evaluation");
  }
  if (typeof body.investigationId !== "string") return error("Invalid monitoring evaluation");
  try {
    const { id } = await params;
    const result = await evaluateStoredRule(ownerId, id, body.investigationId, await investigationStore());
    if (!result) return error("Monitoring rule not found", 404);
    return json(result);
  } catch (cause) {
    return error(publicStorageError(cause), 503);
  }
}
