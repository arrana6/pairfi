import { assertResearchSurface, intelligenceCapabilities } from "../evidence/security";

const SECRET_MARKERS = [/postgresql:\/\//i, /postgres:\/\//i, /Bearer\s+\S{16,}/i, /PAIRFI_INTELLIGENCE_API_TOKEN/i, /INTELLIGENCE_DATABASE_URL/i, /DISCOVERY_DATABASE_URL/i];

export function assertIntelligenceHostedSurface(value: object): void {
  assertResearchSurface(intelligenceCapabilities);
  assertResearchSurface(value);
  if ("executionAllowed" in value && value.executionAllowed !== false) {
    throw new Error("Hosted intelligence surface allows execution");
  }
}

export function responseLeaksSecrets(serialized: string, secrets: string[] = []): boolean {
  if (SECRET_MARKERS.some((pattern) => pattern.test(serialized))) return true;
  return secrets.some((secret) => secret.length >= 8 && serialized.includes(secret));
}

/** Strip accidental secret-bearing fields from a proxied JSON body before returning to the browser. */
export function sanitizeIntelligenceProxyBody(body: unknown, secrets: string[] = []): unknown {
  if (body == null) return body;
  const serialized = JSON.stringify(body);
  if (!responseLeaksSecrets(serialized, secrets)) return body;
  return { error: "Intelligence backend returned an unsafe payload", code: "INTELLIGENCE_UNSAFE_PAYLOAD" };
}
