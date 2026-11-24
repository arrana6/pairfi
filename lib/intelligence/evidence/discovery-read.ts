import pg from "pg";

const LOCAL = new Set(["127.0.0.1", "localhost"]);
const ALLOWED = new Set(["/pairfi_discovery", "/pairfi_discovery_fixture", "/pairfi"]);
const REFUSED_ROLES = new Set(["pairfi", "postgres", "pairfi_discovery_owner", "pairfi_discovery_ingest", "pairfi_discovery_maintenance"]);
const REFUSED = new Set(["/pairfi_evidence_dev", "/pairfi_native_46630", "/postgres"]);

export class DiscoveryReadUnavailable extends Error {}

/** Local Discovery URL only. The evidence database and native database are refused. */
export function discoveryReadUrl(env: Record<string, string | undefined> = process.env): string {
  if (env.VERCEL === "1") throw new DiscoveryReadUnavailable("Hosted Preview cannot open the Discovery database.");
  const url = env.DISCOVERY_DATABASE_URL?.trim();
  if (!url) throw new DiscoveryReadUnavailable("DISCOVERY_DATABASE_URL is not configured.");
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new DiscoveryReadUnavailable("DISCOVERY_DATABASE_URL is not a PostgreSQL URL.");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new DiscoveryReadUnavailable("DISCOVERY_DATABASE_URL is not a PostgreSQL URL.");
  }
  if (!LOCAL.has(parsed.hostname)) throw new DiscoveryReadUnavailable("Discovery reads must use a local database.");
  if (REFUSED_ROLES.has(decodeURIComponent(parsed.username))) {
    throw new DiscoveryReadUnavailable("Discovery reads must use a SELECT-only role.");
  }
  const name = decodeURIComponent(parsed.pathname);
  if (REFUSED.has(name) || !ALLOWED.has(name)) {
    throw new DiscoveryReadUnavailable("Discovery reads must use the local Discovery database.");
  }
  return url;
}

const pools = new Map<string, pg.Pool>();

// Discovery stores UTC wall time in timestamp columns. node-pg otherwise reads them in the process timezone.
pg.types.setTypeParser(1114, (value: string) => new Date(`${value.replace(" ", "T")}Z`));

function poolFor(url: string): pg.Pool {
  const existing = pools.get(url);
  if (existing) return existing;
  const pool = new pg.Pool({
    connectionString: url,
    max: 2,
    connectionTimeoutMillis: 1_000,
    application_name: "pairfi_evidence_discovery_read",
    options: "-c default_transaction_read_only=on -c statement_timeout=3500",
  });
  pools.set(url, pool);
  return pool;
}

export function assertDiscoverySelect(sql: string): void {
  const text = sql.trim().toLowerCase();
  if (!text.startsWith("select")) throw new DiscoveryReadUnavailable("Discovery reader is read-only.");
  if (/\b(insert|update|delete|truncate|drop|alter|create|grant|revoke)\b/i.test(sql)) {
    throw new DiscoveryReadUnavailable("Discovery reader is read-only.");
  }
}

const checked = new WeakSet<pg.Pool>();

async function assertReadOnlySession(pool: pg.Pool): Promise<void> {
  if (checked.has(pool)) return;
  const result = await pool.query("SELECT current_setting('is_superuser') AS super, current_setting('transaction_read_only') AS readonly");
  const row = result.rows[0] as { super?: string; readonly?: string } | undefined;
  if (row?.super === "on" || row?.readonly !== "on") {
    throw new DiscoveryReadUnavailable("Discovery connection is not a SELECT-only session.");
  }
  checked.add(pool);
}

export async function discoveryRead<T>(sql: string, params: unknown[], env: Record<string, string | undefined> = process.env): Promise<T[]> {
  assertDiscoverySelect(sql);
  const pool = poolFor(discoveryReadUrl(env));
  await assertReadOnlySession(pool);
  const result = await pool.query(sql, params);
  return result.rows as T[];
}
