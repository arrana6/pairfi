import { THEME_NARRATIVES } from "@/lib/product/catalog";
export type NarrativeIdentity = { status: "known"; name: string } | { status: "absent" } | { status: "unavailable" };
export async function narrativeIdentity(slug: string, lookup: (slug: string) => Promise<{ authoritative: boolean; entity: { name: string } | null }>): Promise<NarrativeIdentity> {
  const theme = THEME_NARRATIVES.find(t => t.narrativeSlug === slug);
  if (theme) return { status: "known", name: theme.label };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([lookup(slug), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Registry timeout")), 9000); })]);
    if (!result.authoritative) return { status: "unavailable" };
    return result.entity ? { status: "known", name: result.entity.name } : { status: "absent" };
  } catch { return { status: "unavailable" }; } finally { clearTimeout(timer); }
}
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function statusDocument(status: 404 | 503, title: string, description: string, parent: string, label: string, retry = false): Response {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)} · DEXOMO</title><style>body{font:16px system-ui;background:#0a1220;color:#eef2ff;margin:0;padding:24px;line-height:1.6}main{max-width:680px;margin:10vh auto;overflow-wrap:anywhere}a{color:#b3c9ff;display:inline-block;margin:8px 24px 8px 0;padding:8px 0}</style></head><body><main><p>PAIRFI</p><h1>${escape(title)}</h1><p role="status">${escape(description)}</p><a href="${escape(parent)}">${escape(label)}</a>${retry ? '<a href="">Retry</a>' : ''}</main></body></html>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}
export function disabledCapability(path: string): { title: string; parent: string } | null {
  if (/^\/(discovery\/)?assets\/[^/]+\/graph\/?$/.test(path)) return { title: "Pair Graph unavailable", parent: path.replace(/\/graph\/?$/, "") };
  if (/^\/discovery\/markets\/[^/]+\/[^/]+\/[^/]+\/passport\/?$/.test(path)) return { title: "Pair Passport unavailable", parent: path.replace(/\/passport\/?$/, "") };
  return null;
}
export function capabilityResponse() {
  return Response.json({ available: false, code: "CAPABILITY_UNAVAILABLE", error: "This capability is unavailable until its data service is connected." }, { status: 503, headers: { "cache-control": "no-store" } });
}
