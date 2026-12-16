/**
 * Disposable PostgreSQL target for the ARM64 runtime probe.
 * This module does not open a socket. It only accepts or rejects a URL.
 */

export const PROBE_DATABASE_PREFIX = "dexomo_probe_";
export const PROBE_ROLE_PREFIX = "dexomo_probe_";
export const PROBE_DATABASE_ENV = "DEXOMO_PROBE_DATABASE_URL";

export const PRODUCTION_ROLES = ["discovery_writer", "discovery_reader", "discovery_migrator"] as const;

const PRODUCTION_URL_ENV = [
  "DISCOVERY_DATABASE_URL",
  "DATABASE_URL",
  "AGENTS_DATABASE_URL",
  "PAIRFI_NATIVE_DATABASE_URL",
] as const;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

export type ProbeDatabaseTarget = {
  connectionString: string;
  database: string;
  user: string;
  host: string;
  port: string;
};

function identity(value: string | undefined): string {
  return decodeURIComponent(value ?? "").trim();
}

function parsedProduction(env: Record<string, string | undefined>): URL[] {
  const urls: URL[] = [];
  for (const name of PRODUCTION_URL_ENV) {
    const raw = env[name]?.trim();
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol === "postgresql:" || url.protocol === "postgres:") urls.push(url);
    } catch {
      // A malformed production variable is not a credential this probe can compare.
    }
  }
  return urls;
}

export function assertProbeDatabaseUrl(
  raw: string | undefined,
  env: Record<string, string | undefined> = {},
): ProbeDatabaseTarget {
  const value = raw?.trim() ?? "";
  if (!value) {
    throw new Error(`${PROBE_DATABASE_ENV} is missing. Refusing to open a database connection.`);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${PROBE_DATABASE_ENV} is malformed. Refusing to open a database connection.`);
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new Error(`${PROBE_DATABASE_ENV} must be a PostgreSQL URL. Refusing to open a database connection.`);
  }
  const database = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  if (!database || database.includes("/")) {
    throw new Error(`${PROBE_DATABASE_ENV} must name one database. Refusing to open a database connection.`);
  }
  if (database === "pairfi_discovery" || database === "pairfi" || database === "postgres") {
    throw new Error(`Refusing database ${database}. The probe only opens a ${PROBE_DATABASE_PREFIX}* database.`);
  }
  if (!database.startsWith(PROBE_DATABASE_PREFIX) || !/^dexomo_probe_[a-z0-9_]+$/.test(database)) {
    throw new Error(`Refusing database ${database}. The probe database name must use the ${PROBE_DATABASE_PREFIX} prefix.`);
  }
  const user = identity(url.username);
  const password = identity(url.password);
  if (!user || !password) {
    throw new Error(`${PROBE_DATABASE_ENV} is missing credentials. Refusing to open a database connection.`);
  }
  if (PRODUCTION_ROLES.includes(user as (typeof PRODUCTION_ROLES)[number]) || !user.startsWith(PROBE_ROLE_PREFIX)) {
    throw new Error("Refusing the database role. The probe requires a dedicated dexomo_probe_ role.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`Refusing database host ${host || "an empty host"}. The probe only opens a loopback database.`);
  }
  for (const production of parsedProduction(env)) {
    const productionUser = identity(production.username);
    const productionPassword = identity(production.password);
    if ((productionUser && user === productionUser) || (productionPassword && password === productionPassword)) {
      throw new Error("Refusing production database credentials. The probe requires a dedicated role and password.");
    }
    const productionDatabase = decodeURIComponent(production.pathname).replace(/^\/+/, "");
    if (productionDatabase && database === productionDatabase) {
      throw new Error(`Refusing database ${database}. The probe database must not match a configured production URL.`);
    }
  }
  return {
    connectionString: value,
    database,
    user,
    host,
    port: url.port,
  };
}
