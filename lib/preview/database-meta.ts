/** Safe DATABASE_URL metadata. Never returns user, password, or the raw URL. */

export type PreviewDatabaseMeta = {
  provider: string;
  host: string;
  port: string | null;
  database: string | null;
  ssl: boolean;
  localhost: boolean;
  schema: string | null;
};

function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".local");
}

export function isLocalDatabaseUrl(url: string | undefined): boolean {
  const value = (url ?? "").trim();
  if (!value) return true;
  try {
    const parsed = new URL(value.replace(/^postgresql:/i, "postgres:"));
    return isLocalHost(parsed.hostname);
  } catch {
    return true;
  }
}

export function previewDatabaseMeta(url: string | undefined): PreviewDatabaseMeta | null {
  const value = (url ?? "").trim();
  if (!/^postgres(ql)?:\/\//i.test(value)) return null;
  try {
    const parsed = new URL(value.replace(/^postgresql:/i, "postgres:"));
    const host = parsed.hostname;
    const sslmode = (parsed.searchParams.get("sslmode") ?? "").toLowerCase();
    const ssl =
      sslmode === "require" ||
      sslmode === "verify-full" ||
      parsed.searchParams.has("ssl") ||
      host.endsWith("neon.tech") ||
      host.endsWith("supabase.co") ||
      host.includes("rds.amazonaws.com") ||
      host.includes("pooler.supabase");
    let provider = "postgresql";
    if (host.endsWith("neon.tech") || host.includes(".neon.")) provider = "neon";
    else if (host.includes("supabase")) provider = "supabase";
    else if (host.includes("rds.amazonaws.com")) provider = "aws-rds";
    else if (host.includes("vercel-storage") || host.includes("postgres.vercel-storage")) provider = "vercel-postgres";
    const database = decodeURIComponent(parsed.pathname.replace(/^\//, "")) || null;
    return {
      provider,
      host,
      port: parsed.port || null,
      database,
      ssl,
      localhost: isLocalHost(host),
      schema: parsed.searchParams.get("schema"),
    };
  } catch {
    return null;
  }
}
