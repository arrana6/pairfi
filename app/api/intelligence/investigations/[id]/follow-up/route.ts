import { error, json } from "@/lib/api/serialize";
import { readAgentOwnerId } from "@/lib/agents/definitions/owner";
import { publicStorageError } from "@/lib/intelligence/evidence/database";
import { askFollowUp, investigationStore } from "@/lib/intelligence/evidence/service";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) return error("Sign in required.", 401);
  const text = await req.text();
  if (text.length > 4_096) return error("Request is too large", 413);
  let body: { question?: unknown };
  try {
    body = JSON.parse(text) as { question?: unknown };
  } catch {
    return error("Invalid stored-evidence lookup");
  }
  if (typeof body.question !== "string") return error("Invalid stored-evidence lookup");
  try {
    const { id } = await params;
    const answer = await askFollowUp(ownerId, id, body.question, await investigationStore());
    if (!answer) return error("Investigation not found", 404);
    return json(answer);
  } catch (cause) {
    return error(publicStorageError(cause), 503);
  }
}
