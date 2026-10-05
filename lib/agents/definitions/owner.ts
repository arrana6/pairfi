import { cookies } from "next/headers";
import { AGENT_OWNER_COOKIE, createAgentOwnerId, isAgentOwnerId } from "@/lib/agents/definitions/owner-id";

export async function readAgentOwnerId(): Promise<string | null> {
  const jar = await cookies();
  const value = jar.get(AGENT_OWNER_COOKIE)?.value;
  return value && isAgentOwnerId(value) ? value : null;
}

export async function ensureAgentOwnerId(): Promise<string> {
  const existing = await readAgentOwnerId();
  if (existing) return existing;
  const id = createAgentOwnerId();
  const jar = await cookies();
  jar.set(AGENT_OWNER_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 400,
  });
  return id;
}
