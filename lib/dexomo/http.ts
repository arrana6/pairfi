import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { json } from "@/lib/api/serialize";
import { tradingFlagsFromEnv } from "@/lib/dexomo/flags";
import type { EngineContext } from "@/lib/dexomo/engine";
import type { EngineResult } from "@/lib/dexomo/records";
import { TradingSessionConfigError, readTradingActor, TRADING_COOKIE } from "@/lib/dexomo/session";

export function engineContext(): EngineContext {
  return { newId: () => crypto.randomUUID(), flags: tradingFlagsFromEnv() };
}

export function engineResponse<T>(result: EngineResult<T>) {
  if (result.ok) return json(result);
  const message = "message" in result ? result.message : "Rejected";
  return json({ ...result, error: message }, { status: statusFor(result.code) });
}

export function statusFor(code: string): number {
  if (code === "VALIDATION") return 400;
  if (code === "NOT_FOUND") return 404;
  if (code === "CONFLICT") return 409;
  if (
    code === "FORBIDDEN" ||
    code === "CONSENT_REQUIRED" ||
    code === "CONSENT_OUTDATED" ||
    code === "LIVE_TRADING_DISABLED" ||
    code === "LIVE_VENUE_NOT_WIRED"
  ) {
    return 403;
  }
  return 422;
}

export async function actorOrResponse() {
  try {
    const actor = await readTradingActor();
    if (!actor) return { actor: null, response: json({ ok: false, code: "UNAUTHENTICATED", message: "Sign in with the paper-trading session first. A wallet connection alone is not enough." }, { status: 401 }) };
    return { actor, response: null };
  } catch (error) {
    if (error instanceof TradingSessionConfigError) {
      return { actor: null, response: json({ ok: false, code: "SESSION_NOT_CONFIGURED", message: error.message }, { status: 503 }) };
    }
    throw error;
  }
}

export function setTradingCookie(response: NextResponse, token: string, expiresAt: Date) {
  response.cookies.set(TRADING_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    expires: expiresAt,
    path: "/",
  });
  return response;
}

export async function clientMeta() {
  const h = await headers();
  return {
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
    userAgent: h.get("user-agent") ?? undefined,
  };
}
