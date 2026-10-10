import { AgentLimitError } from "@/lib/agents/runtime/limits";
import { NextResponse } from "next/server";
import { applicationError } from "@/lib/agents/live/application-proxy";

export function agentJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function agentFailure(error: unknown) {
  if (error instanceof AgentLimitError) return agentJson({ error: error.message }, 429);
  const mapped = applicationError(error);
  if (mapped) return agentJson(mapped.body, mapped.status);
  throw error;
}
