import { intelligenceApiConfigured, intelligenceBackendMode, type IntelligenceBackendMode } from "./config";
import { callIntelligenceApi } from "./client";
import { assertIntelligenceHostedSurface } from "./security";

export interface IntelligenceHealthReport {
  ok: boolean;
  mode: IntelligenceBackendMode;
  remoteConfigured: boolean;
  executionAllowed: false;
  researchOnly: true;
  detail: string;
  remoteStatus?: number;
}

export async function probeIntelligenceHealth(input: {
  previewHost: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<IntelligenceHealthReport> {
  const env = input.env ?? process.env;
  const mode = intelligenceBackendMode(env);
  const remoteConfigured = intelligenceApiConfigured(env);
  assertIntelligenceHostedSurface(intelligenceCapabilitiesStub());

  if (mode === "unavailable") {
    return {
      ok: false,
      mode,
      remoteConfigured,
      executionAllowed: false,
      researchOnly: true,
      detail: "Hosted intelligence backend endpoints/credentials are unavailable. Fail closed.",
    };
  }

  if (mode === "local-db") {
    return {
      ok: true,
      mode,
      remoteConfigured,
      executionAllowed: false,
      researchOnly: true,
      detail: "Local Evidence database mode. Remote intelligence backend is not required.",
    };
  }

  const result = await callIntelligenceApi({
    method: "GET",
    path: "/health/intelligence",
    previewHost: input.previewHost,
    timeoutMs: 3_000,
    maxResponseBytes: 64_000,
    env,
    fetchImpl: input.fetchImpl,
  });

  if (result.status !== 200) {
    return {
      ok: false,
      mode,
      remoteConfigured,
      executionAllowed: false,
      researchOnly: true,
      detail: "Remote intelligence health check failed closed.",
      remoteStatus: result.status,
    };
  }

  return {
    ok: true,
    mode,
    remoteConfigured,
    executionAllowed: false,
    researchOnly: true,
    detail: "Remote intelligence health check succeeded.",
    remoteStatus: 200,
  };
}

function intelligenceCapabilitiesStub() {
  return {
    executionAllowed: false as const,
    researchOnly: true as const,
  };
}
