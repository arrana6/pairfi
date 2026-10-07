import { NextResponse } from "next/server";
import { applicationError } from "@/lib/agents/live/application-proxy";

export function agentJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function agentFailure(error: unknown) {
  const mapped = applicationError(error);
  if (mapped) return agentJson(mapped.body, mapped.status);
  throw error;
}
