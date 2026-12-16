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

const EXPLICIT_LOOPBACK = /^(127\.0\.0\.1|\[::1\]):5432$/;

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

function explicitDestination(value: string): { user: string; password: string; host: string; database: string } {
  if (value.includes("#")) {
    throw new Error("Refusing a PostgreSQL URL fragment. The probe URL must identify only an explicit loopback TCP destination.");
  }
  if (value.includes("?")) {
    throw new Error("Refusing PostgreSQL URL query parameters. The probe URL must identify only an explicit loopback TCP destination.");
  }
  if (/[\s\u0000\\]/.test(value)) {
    throw new Error("Refusing an ambiguous PostgreSQL URL. The probe URL must identify only an explicit loopback TCP destination.");
  }
  const scheme = /^(postgres(?:ql)?):\/\//.exec(value);
  if (!scheme) {
    throw new Error(`${PROBE_DATABASE_ENV} is malformed. Refusing to open a database connection.`);
  }
  const rest = value.slice(scheme[0].length);
  const slash = rest.indexOf("/");
  if (slash <= 0 || rest.includes("/", slash + 1)) {
    throw new Error("Refusing an ambiguous PostgreSQL URL. The probe URL must identify only an explicit loopback TCP destination.");
  }
  const authority = rest.slice(0, slash);
  const path = rest.slice(slash);
  const at = authority.indexOf("@");
  if (at < 0) {
    throw new Error(`${PROBE_DATABASE_ENV} is missing credentials. Refusing to open a database connection.`);
  }
  if (at === 0 || authority.indexOf("@", at + 1) !== -1) {
    throw new Error("Refusing an ambiguous PostgreSQL URL. The probe URL must identify only an explicit loopback TCP destination.");
  }
  const hostport = authority.slice(at + 1);
  if (hostport.includes("%")) {
    throw new Error("Refusing an encoded database host. The probe URL must identify only an explicit loopback TCP destination.");
  }
  const destination = EXPLICIT_LOOPBACK.exec(hostport);
  if (!destination) {
    if (!hostport.includes(":")) {
      throw new Error("Refusing an omitted port. The probe requires explicit port 5432.");
    }
    const port = /:(\d+)$/.exec(hostport);
    if (port && port[1] !== "5432") {
      throw new Error(`Refusing database port ${port[1]}. The probe requires explicit port 5432.`);
    }
    const host = hostport.replace(/:\d+$/, "").replace(/^\[|\]$/g, "") || "an empty host";
    throw new Error(`Refusing database host ${host}. The probe requires explicit loopback TCP 127.0.0.1 or [::1].`);
  }
  if (path.includes("%")) {
    throw new Error("Refusing an encoded database name or separator. The probe URL must identify only an explicit loopback TCP destination.");
  }
  const database = path.slice(1);
  const userinfo = authority.slice(0, at);
  const colon = userinfo.indexOf(":");
  if (colon <= 0 || userinfo.slice(colon + 1).length === 0) {
    throw new Error(`${PROBE_DATABASE_ENV} is missing credentials. Refusing to open a database connection.`);
  }
  let user: string;
  let password: string;
  try {
    user = decodeURIComponent(userinfo.slice(0, colon));
    password = decodeURIComponent(userinfo.slice(colon + 1));
  } catch {
    throw new Error(`${PROBE_DATABASE_ENV} is malformed. Refusing to open a database connection.`);
  }
  if (!user || !password || /[/?#@\\\s\u0000]/.test(user) || /[/?#@\\\s\u0000]/.test(password)) {
    throw new Error("Refusing ambiguous encoded credentials. The probe URL must identify only an explicit loopback TCP destination.");
  }
  return {
    user,
    password,
    host: destination[1] === "[::1]" ? "::1" : "127.0.0.1",
    database,
  };
}

export function assertProbeDatabaseUrl(
  raw: string | undefined,
  env: Record<string, string | undefined> = {},
): ProbeDatabaseTarget {
  const value = raw?.trim() ?? "";
  if (!value) {
    throw new Error(`${PROBE_DATABASE_ENV} is missing. Refusing to open a database connection.`);
  }
  if (value.includes("#")) {
    throw new Error("Refusing a PostgreSQL URL fragment. The probe URL must identify only an explicit loopback TCP destination.");
  }
  if (value.includes("?")) {
    throw new Error("Refusing PostgreSQL URL query parameters. The probe URL must identify only an explicit loopback TCP destination.");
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
  const explicit = explicitDestination(value);
  const parsedHost = url.hostname.replace(/^\[|\]$/g, "");
  if (parsedHost !== explicit.host || url.port !== "5432" || decodeURIComponent(url.pathname) !== `/${explicit.database}`) {
    throw new Error("Refusing an ambiguous PostgreSQL URL. The probe URL must identify only an explicit loopback TCP destination.");
  }
  const database = explicit.database;
  if (!database || database.includes("/")) {
    throw new Error(`${PROBE_DATABASE_ENV} must name one database. Refusing to open a database connection.`);
  }
  if (database === "pairfi_discovery" || database === "pairfi" || database === "postgres") {
    throw new Error(`Refusing database ${database}. The probe only opens a ${PROBE_DATABASE_PREFIX}* database.`);
  }
  if (!database.startsWith(PROBE_DATABASE_PREFIX) || !/^dexomo_probe_[a-z0-9_]+$/.test(database)) {
    throw new Error(`Refusing database ${database}. The probe database name must use the ${PROBE_DATABASE_PREFIX} prefix.`);
  }
  const user = explicit.user;
  const password = explicit.password;
  if (identity(url.username) !== user || identity(url.password) !== password) {
    throw new Error("Refusing ambiguous encoded credentials. The probe URL must identify only an explicit loopback TCP destination.");
  }
  if (PRODUCTION_ROLES.includes(user as (typeof PRODUCTION_ROLES)[number]) || !user.startsWith(PROBE_ROLE_PREFIX)) {
    throw new Error("Refusing the database role. The probe requires a dedicated dexomo_probe_ role.");
  }
  const host = explicit.host;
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
    port: "5432",
  };
}
