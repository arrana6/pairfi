import { AVAILABILITY, PROVIDER_STATUS } from "../constants";
import { providerResult, type FetchLike, type ProviderResult } from "./types";

export type ProjectLinkIntel = {
  url: string;
  provenance: string;
};

export function projectWebsiteFromSources(urls: Array<{ url: string | null | undefined; provenance: string }>): ProviderResult<ProjectLinkIntel> {
  const hit = urls.find((u) => typeof u.url === "string" && /^https?:\/\//i.test(u.url));
  if (!hit || !hit.url) {
    return providerResult("website", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND, {
      reason: "No project website URL was present in indexed or provider metadata.",
    });
  }
  return providerResult("website", PROVIDER_STATUS.FOUND, AVAILABILITY.FOUND, {
    url: hit.url,
    provenance: hit.provenance,
    title: "Project website",
    data: { url: hit.url, provenance: hit.provenance },
  });
}

export function githubFromSources(urls: Array<{ url: string | null | undefined; provenance: string }>): ProviderResult<ProjectLinkIntel> {
  const hit = urls.find((u) => typeof u.url === "string" && /github\.com/i.test(u.url));
  if (!hit || !hit.url) {
    return providerResult("github", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND, {
      reason: "No GitHub URL was present in indexed or provider metadata.",
    });
  }
  return providerResult("github", PROVIDER_STATUS.FOUND, AVAILABILITY.FOUND, {
    url: hit.url,
    provenance: hit.provenance,
    title: "Project GitHub",
    data: { url: hit.url, provenance: hit.provenance },
  });
}

/**
 * Optional public GitHub repo metadata. Never invents a repo. Fetch is injected for tests.
 */
export async function enrichGithubRepo(
  url: string,
  fetchImpl?: FetchLike,
): Promise<ProviderResult<{ url: string; fullName: string | null; description: string | null }>> {
  const parsed = url.match(/github\.com\/([^/]+)\/([^/#?]+)/i);
  if (!parsed) {
    return providerResult("github", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
      reason: "GitHub URL was present but is not a recognized owner/repo path.",
      url,
    });
  }
  const owner = parsed[1]!;
  const repo = parsed[2]!.replace(/\.git$/, "");
  const api = `https://api.github.com/repos/${owner}/${repo}`;
  try {
    const res = await (fetchImpl ?? fetch)(api, {
      headers: { accept: "application/vnd.github+json", "user-agent": "pairfi-ai-dyor" },
    });
    if (res.status === 404) {
      return providerResult("github", PROVIDER_STATUS.NOT_FOUND, AVAILABILITY.NOT_FOUND, { url, reason: "GitHub repo was not found." });
    }
    if (!res.ok) {
      return providerResult("github", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
        url,
        reason: `GitHub returned HTTP ${res.status}.`,
      });
    }
    const body = (await res.json()) as { full_name?: string; description?: string | null; html_url?: string };
    return providerResult("github", PROVIDER_STATUS.FOUND, AVAILABILITY.FOUND, {
      url: body.html_url ?? url,
      data: { url: body.html_url ?? url, fullName: body.full_name ?? `${owner}/${repo}`, description: body.description ?? null },
    });
  } catch (err) {
    return providerResult("github", PROVIDER_STATUS.UNAVAILABLE, AVAILABILITY.UNAVAILABLE, {
      url,
      reason: err instanceof Error ? err.message : "GitHub request failed.",
    });
  }
}
