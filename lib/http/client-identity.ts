/**
 * Client identity for public rate limits.
 * Forwarded headers count only when this process is behind a proxy that sets them.
 * A caller-supplied X-Forwarded-For is not a distinct client.
 */

const SINGLE_IP = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{2,}$/i;

function singleIp(value: string | null | undefined): string | null {
  const ip = value?.trim() ?? "";
  if (!ip || ip.includes(",") || !SINGLE_IP.test(ip)) return null;
  return ip.toLowerCase();
}

export function trustedClientIdentity(req: { headers: { get(name: string): string | null } }, env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL === "1") {
    const real = singleIp(req.headers.get("x-real-ip"));
    if (real) return `vercel:${real}`;
    const platform = req.headers.get("x-vercel-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean).at(-1);
    const forwarded = singleIp(platform);
    if (forwarded) return `vercel:${forwarded}`;
    return "vercel:unidentified";
  }
  if (env.PAIRFI_TRUSTED_PROXY === "1") {
    const real = singleIp(req.headers.get("x-real-ip"));
    if (real) return `proxy:${real}`;
    return "proxy:unidentified";
  }
  return "direct";
}
