import { hostedPublicWebRuntime } from "@/lib/server/hosted-environment";

/** Future separately hosted intelligence backend. Unconfigured/disabled by default. */
export const INTELLIGENCE_API_URL_ENV = "PAIRFI_INTELLIGENCE_API_URL";
export const INTELLIGENCE_API_TOKEN_ENV = "PAIRFI_INTELLIGENCE_API_TOKEN";

export type IntelligenceBackendMode = "local-db" | "remote-https" | "unavailable";

export function intelligenceApiConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return intelligenceApiBase(env) != null;
}

export function intelligenceApiBase(env: Record<string, string | undefined> = process.env): URL | null {
  const raw = env[INTELLIGENCE_API_URL_ENV]?.trim();
  const token = env[INTELLIGENCE_API_TOKEN_ENV] ?? "";
  if (!raw || token.length < 32) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.hash) return null;
    if (url.protocol === "https:") return url;
    if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) return url;
    return null;
  } catch {
    return null;
  }
}

/**
 * Hosted public web runtimes never open DB URLs. They may call a separately hosted
 * intelligence backend over HTTPS when credentials exist; otherwise they are unavailable.
 * Local development prefers the Evidence DB when configured.
 */
export function intelligenceBackendMode(env: Record<string, string | undefined> = process.env): IntelligenceBackendMode {
  if (hostedPublicWebRuntime(env) || env.VERCEL === "1") {
    return intelligenceApiConfigured(env) ? "remote-https" : "unavailable";
  }
  if (env.INTELLIGENCE_DATABASE_URL?.trim()) return "local-db";
  return intelligenceApiConfigured(env) ? "remote-https" : "unavailable";
}

export function intelligenceUnavailableMessage(mode: IntelligenceBackendMode = intelligenceBackendMode()): string {
  if (mode === "unavailable") return "Intelligence backend is not configured.";
  return "Intelligence service is temporarily unavailable.";
}
