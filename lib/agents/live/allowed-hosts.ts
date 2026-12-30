/**
 * Exact-host allowlist for the Agents API `x-pairfi-preview-host` context.
 *
 * Fail-closed rules:
 * - Only exact, lowercase DNS hostnames are accepted. No wildcards, schemes, ports, paths or IPs.
 * - Hosts come from PAIRFI_AGENTS_ALLOWED_HOSTS (comma-separated, max 16) and the existing
 *   single-host PAIRFI_AGENTS_PREVIEW_HOST. If ANY configured entry is malformed, the whole
 *   allowlist is discarded and every host is refused.
 * - A bare public suffix such as `vercel.app` is refused; `*.vercel.app` is never trusted.
 * - The former team-scoped pattern (pairfi-*-me-deb8.vercel.app) is OFF by default and only
 *   honoured when PAIRFI_AGENTS_LEGACY_PREVIEW_HOSTS=1 is set explicitly.
 * - Nothing is allowed when nothing is configured.
 * This check is defence in depth: bearer auth, the Origin refusal and ownership checks in
 * scripts/agents/server.ts still run first and are unchanged.
 */
export const FUNDING_DEMO_HOST = "pairfi-funding-demo.vercel.app";
export const MAX_ALLOWED_HOSTS = 16;
const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const PUBLIC_SUFFIXES = new Set(["vercel.app", "now.sh", "netlify.app", "pages.dev", "workers.dev", "herokuapp.com", "amazonaws.com", "cloudfront.net"]);
const LEGACY_TEAM_PATTERN = /^pairfi-[a-z0-9-]+-me-deb8\.vercel\.app$/;

export type AgentsHostPolicy = { hosts: ReadonlySet<string>; legacyPattern: boolean; valid: boolean };

export function isExactHostname(value: string): boolean {
  return HOSTNAME.test(value) && !PUBLIC_SUFFIXES.has(value) && !/^\d+(?:\.\d+){3}$/.test(value);
}

export function agentsHostPolicy(env: Record<string, string | undefined>): AgentsHostPolicy {
  const configured: string[] = [];
  const list = env.PAIRFI_AGENTS_ALLOWED_HOSTS;
  if (list !== undefined && list.trim() !== "") configured.push(...list.split(",").map(s => s.trim()));
  const single = env.PAIRFI_AGENTS_PREVIEW_HOST;
  if (single !== undefined && single.trim() !== "") configured.push(single.trim());
  const valid = configured.length <= MAX_ALLOWED_HOSTS + 1 && configured.every(isExactHostname);
  return { hosts: valid ? new Set(configured) : new Set(), legacyPattern: valid && env.PAIRFI_AGENTS_LEGACY_PREVIEW_HOSTS === "1", valid };
}

export function isAllowedAgentsHost(host: unknown, env: Record<string, string | undefined>): boolean {
  if (typeof host !== "string" || host.length === 0 || host.length > 253) return false;
  const policy = agentsHostPolicy(env);
  if (!policy.valid) return false;
  if (policy.hosts.has(host)) return true;
  return policy.legacyPattern && LEGACY_TEAM_PATTERN.test(host);
}
