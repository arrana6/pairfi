/** First-line public error text. Empty or non-string values stay on the fallback. Secrets are not echoed. */
export function visibleAgentError(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  const line = value.split("\n")[0]?.trim() || fallback;
  if (/postgres(?:ql)?:\/\/|Bearer\s|PAIRFI_.*TOKEN|AGENTS_DATABASE_URL/i.test(line)) return fallback;
  return line;
}

export async function readAgentErrorResponse(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown; reason?: unknown };
    return visibleAgentError(body.error ?? body.reason, fallback);
  } catch {
    return fallback;
  }
}
