import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { error, json } from "@/lib/api/serialize";
import { isLocalDatabaseUrl, previewDatabaseMeta } from "@/lib/preview/database-meta";
import { unseedPreviewFixtures } from "@/lib/preview/unseed";

export const dynamic = "force-dynamic";

function tokenOk(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || a.length < 32) return false;
  return timingSafeEqual(a, b);
}

function authorized(req: Request): boolean {
  const expected = (process.env.PAIRFI_CUTOVER_TOKEN ?? "").trim();
  if (expected.length < 32) return false;
  if ((process.env.VERCEL_ENV ?? "").trim().toLowerCase() === "production") return false;
  const header = req.headers.get("x-pairfi-cutover-token") ?? "";
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return tokenOk(header, expected) || tokenOk(bearer, expected);
}

/** Fail-closed Preview cutover helper. Disabled unless PAIRFI_CUTOVER_TOKEN is set and VERCEL_ENV is not production. */
export async function GET(req: Request) {
  if (!authorized(req)) return error("Not found", 404);
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "meta";
  const databaseUrl = process.env.DATABASE_URL;
  const meta = previewDatabaseMeta(databaseUrl);
  if (action === "meta") {
    return json({
      connected: Boolean(meta) && !meta?.localhost,
      localhost: meta?.localhost ?? true,
      meta,
    });
  }
  if (action === "export") {
    if (process.env.PAIRFI_ALLOW_DB_EXPORT !== "true") return error("Export disabled", 403);
    if (!databaseUrl || isLocalDatabaseUrl(databaseUrl)) return error("Unexpected database", 409);
    return json({ databaseUrl, meta });
  }
  return error("Unknown action", 400);
}

export async function POST(req: Request) {
  if (!authorized(req)) return error("Not found", 404);
  let body: { action?: string } = {};
  try {
    body = (await req.json()) as { action?: string };
  } catch {
    body = {};
  }
  if (body.action !== "unseed") return error("Unknown action", 400);
  if (process.env.PAIRFI_UNSEED_PREVIEW_FIXTURES !== "true") return error("Unseed disabled", 403);
  if ((process.env.VERCEL_ENV ?? "").trim().toLowerCase() === "production") return error("Forbidden", 403);
  if (isLocalDatabaseUrl(process.env.DATABASE_URL)) return error("Unexpected database", 409);
  const report = await unseedPreviewFixtures(prisma);
  return json({ ok: true, report });
}
