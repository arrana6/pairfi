import { cookies, headers } from "next/headers";
import { USER_SESSION_COOKIE, verifyPrivySession } from "@/lib/auth/privy-session";

/** The legacy owner UUID and client-supplied wallet never establish identity. */
export async function readAgentOwnerId(): Promise<string | null> {
  const h = await headers();
  const origin = h.get("origin");
  if (origin) {
    try { if (new URL(origin).host !== h.get("host")) return null; } catch { return null; }
  }
  const token = (await cookies()).get(USER_SESSION_COOKIE)?.value;
  return token ? (await verifyPrivySession(token))?.ownerId ?? null : null;
}

export async function ensureAgentOwnerId(): Promise<string> {
  const ownerId = await readAgentOwnerId();
  if (!ownerId) throw new Error("Sign in to manage your agents.");
  return ownerId;
}
