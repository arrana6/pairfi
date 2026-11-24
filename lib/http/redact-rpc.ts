/** Strip credentials from RPC URLs before they reach logs or error text. */

const QUERY_SECRET = /^(?:api[_-]?key|key|token|access[_-]?token|secret|password|auth)$/i;
const PUBLIC_PATH = /^(?:rpc|eth|www|v\d+|mainnet|testnet|sepolia)$/i;

function replaceAll(value: string, secret: string, replacement: string): string {
  if (!secret || secret === replacement || !value.includes(secret)) return value;
  return value.split(secret).join(replacement);
}

export function redactRpcUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return value;
  try {
    const url = new URL(value);
    let next = value;
    if (url.password) next = replaceAll(next, url.password, "[REDACTED]");
    if (url.username) next = replaceAll(next, `${decodeURIComponentSafe(url.username)}:`, "[REDACTED]:");
    for (const [key, secret] of url.searchParams) {
      if (!secret || !QUERY_SECRET.test(key)) continue;
      next = replaceAll(next, `${key}=${secret}`, `${key}=[REDACTED]`);
    }
    const last = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
    if (last.length >= 12 && !PUBLIC_PATH.test(last) && /^[A-Za-z0-9._~-]+$/.test(last)) {
      next = next.replace(new RegExp(`/${escapeRegExp(last)}(?=$|[?#])`), "/[REDACTED]");
    }
    return next;
  } catch {
    return value
      .replace(/\/\/([^/\s:@]+):([^@/\s]+)@/g, "//[REDACTED]:[REDACTED]@")
      .replace(/([?&](?:api[_-]?key|key|token|access[_-]?token|secret|password|auth)=)[^&#\s]+/gi, "$1[REDACTED]");
  }
}

export function configuredRpcUrls(env: Record<string, string | undefined> = process.env): string[] {
  return [env.INDEXER_RPC_URL, env.NEXT_PUBLIC_RPC_URL].filter((value): value is string => Boolean(value?.trim()));
}

/** Redact configured indexer/public RPC URLs and any other URL credentials in a log line. */
export function redactRpcCredentials(text: string, knownUrls: Array<string | undefined> = configuredRpcUrls()): string {
  let out = text;
  for (const known of knownUrls) {
    const url = known?.trim();
    if (!url || url.length < 8 || !out.includes(url)) continue;
    out = replaceAll(out, url, redactRpcUrl(url));
  }
  return out.replace(/https?:\/\/[^\s"'<>]+/g, (match) => {
    const trimmed = match.replace(/[),.;]+$/g, "");
    return redactRpcUrl(trimmed) + match.slice(trimmed.length);
  });
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
