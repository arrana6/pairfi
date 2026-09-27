/**
 * Token-level project links. Socials belong to the token, not to each pair.
 * Untrusted creator input — https only, host-allowlisted platforms, never HTML.
 */

export const TOKEN_LINK_KINDS = ["website", "x", "telegram", "discord", "github"] as const;
export type TokenLinkKind = (typeof TOKEN_LINK_KINDS)[number];

export type TokenSocialFields = {
  website?: string | null;
  x?: string | null;
  telegram?: string | null;
  discord?: string | null;
  github?: string | null;
};

export type VisibleTokenLink = {
  kind: TokenLinkKind;
  href: string;
  label: string;
};

const MAX_URL_LENGTH = 200;
const LINK_LABEL: Record<TokenLinkKind, string> = {
  website: "Website",
  x: "X",
  telegram: "Telegram",
  discord: "Discord",
  github: "GitHub",
};

const BLOCKED_WEBSITE_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "::1"]);

function hostOf(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, "");
}

function hostMatches(hostname: string, allowed: readonly string[]): boolean {
  const h = hostOf(hostname);
  return allowed.some((a) => h === a);
}

function parseHttpsUrl(raw: unknown): URL | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (/[\u0000-\u001F\u007F\s<>]/.test(trimmed)) return null;
  if (!/^https:\/\//i.test(trimmed)) return null;
  if (/^(javascript|data|vbscript|file|blob):/i.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (!url.hostname) return null;
  return url;
}

function hasRealPath(url: URL): boolean {
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return path !== "/";
}

export function sanitizeWebsite(raw: string | null | undefined): string | null {
  const url = parseHttpsUrl(raw);
  if (!url) return null;
  if (BLOCKED_WEBSITE_HOSTS.has(hostOf(url.hostname))) return null;
  return url.href;
}

export function sanitizeX(raw: string | null | undefined): string | null {
  const url = parseHttpsUrl(raw);
  if (!url) return null;
  if (!hostMatches(url.hostname, ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"])) return null;
  if (!hasRealPath(url)) return null;
  return url.href;
}

export function sanitizeTelegram(raw: string | null | undefined): string | null {
  const url = parseHttpsUrl(raw);
  if (!url) return null;
  if (!hostMatches(url.hostname, ["t.me", "www.t.me", "telegram.me", "www.telegram.me"])) return null;
  if (!hasRealPath(url)) return null;
  return url.href;
}

export function sanitizeDiscord(raw: string | null | undefined): string | null {
  const url = parseHttpsUrl(raw);
  if (!url) return null;
  const host = hostOf(url.hostname);
  if (host === "discord.gg" || host === "www.discord.gg") {
    if (!hasRealPath(url)) return null;
    return url.href;
  }
  if (host === "discord.com" || host === "www.discord.com" || host === "discordapp.com" || host === "www.discordapp.com") {
    if (!/^\/(invite|servers)(\/|$)/i.test(url.pathname)) return null;
    return url.href;
  }
  return null;
}

export function sanitizeGithub(raw: string | null | undefined): string | null {
  const url = parseHttpsUrl(raw);
  if (!url) return null;
  if (!hostMatches(url.hostname, ["github.com", "www.github.com"])) return null;
  if (!hasRealPath(url)) return null;
  return url.href;
}

export function sanitizeTokenLink(kind: TokenLinkKind, raw: string | null | undefined): string | null {
  switch (kind) {
    case "website":
      return sanitizeWebsite(raw);
    case "x":
      return sanitizeX(raw);
    case "telegram":
      return sanitizeTelegram(raw);
    case "discord":
      return sanitizeDiscord(raw);
    case "github":
      return sanitizeGithub(raw);
  }
}

export function optionalLinkError(kind: TokenLinkKind, raw: string): string | null {
  if (!raw.trim()) return null;
  if (!sanitizeTokenLink(kind, raw)) {
    return `Must be a valid https:// ${LINK_LABEL[kind]} URL`;
  }
  return null;
}

export function persistTokenLinks(fields: TokenSocialFields): Record<TokenLinkKind, string | null> {
  return {
    website: sanitizeWebsite(fields.website),
    x: sanitizeX(fields.x),
    telegram: sanitizeTelegram(fields.telegram),
    discord: sanitizeDiscord(fields.discord),
    github: sanitizeGithub(fields.github),
  };
}

export function visibleTokenLinks(fields: TokenSocialFields): VisibleTokenLink[] {
  const out: VisibleTokenLink[] = [];
  for (const kind of TOKEN_LINK_KINDS) {
    const href = sanitizeTokenLink(kind, fields[kind]);
    if (!href) continue;
    out.push({ kind, href, label: LINK_LABEL[kind] });
  }
  return out;
}

export function descriptionText(raw: string | null | undefined): string {
  const text = typeof raw === "string" ? raw.replace(/\u0000/g, "").trim() : "";
  return text || "No project description provided.";
}

const LOGO_DATA = /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/]+=*$/i;

export function sanitizeLogoUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (LOGO_DATA.test(trimmed) && trimmed.length <= 400_000) return trimmed;
  return sanitizeWebsite(trimmed);
}

export function isSafeExternalHref(href: string): boolean {
  return parseHttpsUrl(href) !== null;
}
