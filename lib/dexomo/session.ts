import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { getTradingStore } from "@/lib/dexomo/get-store";
import type { SessionRecord } from "@/lib/dexomo/records";

export const TRADING_COOKIE = "pairfi_trading";
const SESSION_TTL_SECONDS = 60 * 60 * 8;

export class TradingSessionConfigError extends Error {
  constructor() {
    super("TRADING_SESSION_SECRET must be set (min 16 chars)");
  }
}

function secret() {
  const value = process.env.TRADING_SESSION_SECRET;
  if (!value || value.length < 16) throw new TradingSessionConfigError();
  return new TextEncoder().encode(value);
}

export async function issueTradingSession(wallet: string, meta: { ip?: string; userAgent?: string }) {
  const store = await getTradingStore();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  const session: SessionRecord = {
    id: crypto.randomUUID(),
    wallet: wallet.toLowerCase(),
    expiresAt: expiresAt.toISOString(),
    createdAt: new Date().toISOString(),
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
  };
  await store.saveSession(session);
  const token = await new SignJWT({ sid: session.id, wallet: session.wallet })
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(secret());
  return { token, expiresAt, session };
}

export async function readTradingActor(): Promise<{ wallet: string; sessionId: string } | null> {
  const jar = await cookies();
  const token = jar.get(TRADING_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    const sessionId = typeof payload.sid === "string" ? payload.sid : "";
    const wallet = typeof payload.wallet === "string" ? payload.wallet.toLowerCase() : "";
    if (!sessionId || !wallet) return null;
    const store = await getTradingStore();
    const session = await store.getSession(sessionId);
    if (!session || session.wallet !== wallet || Date.parse(session.expiresAt) <= Date.now()) return null;
    return { wallet, sessionId };
  } catch (error) {
    if (error instanceof TradingSessionConfigError) throw error;
    return null;
  }
}
