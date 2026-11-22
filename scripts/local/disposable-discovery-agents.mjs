// Local disposable schema split. Dry-run unless PAIRFI_LOCAL_DISPOSABLE_APPLY=1.
// Does not read .env. Does not open port 55440, pairfi_native_46630, Oracle, or AWS.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, ".local", "disposable");
const offlineEnvPath = path.join(outDir, "offline.env");
const DIFF_URL = "postgresql://offline:offline@127.0.0.1:1/pairfi_diff_offline";

const DISCOVERY_MODELS = [
  "DiscoveredAsset",
  "MarketVenue",
  "DiscoveredMarket",
  "DiscoveredSwap",
  "LiquiditySnapshot",
  "DiscoveredCandle",
  "DiscoveryIndexerState",
  "DiscoveryMetricBucket",
  "DiscoveryMetricCursor",
];

const AGENT_MODELS = [
  "AgentSuggestion",
  "AgentPairProposal",
  "AgentDefinition",
  "AgentRun",
  "AgentSignal",
  "AgentActivity",
  "AssetObservation",
  "PoolObservation",
  "AgentOwnerRuntime",
  "AgentNotification",
  "AgentNotificationPreference",
  "AgentEmailDelivery",
];

const SHARED_FORBIDDEN = [
  "TokenTransfer",
  "WalletTokenBalance",
  "HolderSnapshot",
  "WalletObservation",
  "TokenTransferCursor",
  "Pair",
  "Asset",
  "Token",
  "Trade",
];

const HEADER = `generator client {
  provider = "prisma-client"
  output   = "./generated"
}

datasource db {
  provider = "postgresql"
}

`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function modelsIn(text) {
  return [...text.matchAll(/^model (\w+) \{/gm)].map((match) => match[1]);
}

function sameList(actual, expected) {
  return actual.length === expected.length && actual.every((name, index) => name === expected[index]);
}

function sliceSchemas(source) {
  const discoveryStart = source.indexOf("model DiscoveredAsset {");
  const transferStart = source.indexOf("model TokenTransfer {");
  const agentsStart = source.indexOf("enum AgentKind {");
  if (discoveryStart < 0 || transferStart < 0 || agentsStart < 0) {
    fail("Canonical schema is missing the discovery, transfer, or agents boundary.");
  }
  if (!(discoveryStart < transferStart && transferStart < agentsStart)) {
    fail("Canonical schema boundaries are out of order.");
  }
  const discoveryBody = source.slice(discoveryStart, transferStart);
  const agentsBody = source.slice(agentsStart);
  if (!sameList(modelsIn(discoveryBody), DISCOVERY_MODELS)) {
    fail(`Discovery slice models changed: ${modelsIn(discoveryBody).join(", ")}`);
  }
  if (!sameList(modelsIn(agentsBody), AGENT_MODELS)) {
    fail(`Agents slice models changed: ${modelsIn(agentsBody).join(", ")}`);
  }
  if (/model (Token|Pair|Asset|Agent|Wallet|Holder|Trade)\b/.test(discoveryBody)) {
    fail("Discovery slice includes a non-discovery model.");
  }
  if (/model (Discovered|Discovery|MarketVenue|LiquiditySnapshot|TokenTransfer|Pair|Asset|Token|Trade)\b/.test(agentsBody)) {
    fail("Agents slice includes a non-agent model.");
  }
  return {
    discovery: `${HEADER}${discoveryBody}`,
    agents: `${HEADER}${agentsBody}`,
  };
}

function assertSql(sql, required, forbiddenTables) {
  if (!sql.trim()) fail("prisma migrate diff returned empty SQL.");
  for (const name of required) {
    if (!sql.includes(`"${name}"`)) fail(`SQL is missing "${name}".`);
  }
  for (const name of forbiddenTables) {
    if (sql.includes(`"${name}"`)) fail(`SQL contains forbidden table "${name}".`);
  }
  if (sql.includes("pairfi_native_46630") || sql.includes("55440")) {
    fail("SQL contains a refused database or port.");
  }
  const urls = sql.match(/postgres(?:ql)?:\/\/[^\s'"]+/g) ?? [];
  for (const url of urls) {
    const parsed = new URL(url);
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
      fail("SQL contains a non-local URL.");
    }
    if (parsed.port === "55440") fail("SQL contains port 55440.");
  }
}

function migrateDiff(schemaPath) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.includes("DATABASE") || key === "VERCEL" || key.startsWith("PG")) delete env[key];
  }
  env.DATABASE_URL = DIFF_URL;
  env.DOTENV_CONFIG_PATH = offlineEnvPath;
  const result = spawnSync(
    "pnpm",
    ["exec", "prisma", "migrate", "diff", "--from-empty", `--to-schema=${schemaPath}`, "--script"],
    { cwd: root, env, encoding: "utf8" },
  );
  if (result.status !== 0) {
    fail(result.stderr || result.stdout || "prisma migrate diff failed.");
  }
  const sql = result.stdout.replace(/^Loaded Prisma config[^\n]*\n/gm, "");
  if (sql.includes("--from-config-datasource") || sql.includes("to-config-datasource")) {
    fail("prisma migrate diff used the configured datasource.");
  }
  return sql;
}

function assertApplyUrl(value, expectedName) {
  if (!value?.trim()) fail(`${expectedName} URL is missing. Set it in the process environment.`);
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    fail(`${expectedName} URL must be a PostgreSQL URL.`);
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    fail(`${expectedName} URL must be a PostgreSQL URL.`);
  }
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    fail(`${expectedName} URL must use 127.0.0.1 or localhost.`);
  }
  if (parsed.port === "55440" || value.includes("55440") || value.includes("pairfi_native_46630")) {
    fail(`${expectedName} URL is refused.`);
  }
  if (parsed.port !== "" && parsed.port !== "5432") {
    fail(`${expectedName} URL must use port 5432.`);
  }
  const name = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
  if (name !== expectedName) fail(`${expectedName} URL names ${name || "an empty database"}.`);
  if (parsed.username && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(parsed.username)) {
    fail(`${expectedName} URL role is not a plain local role name.`);
  }
  return parsed;
}

function pgEnv(parsed) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("PG") || key.includes("DATABASE")) delete env[key];
  }
  env.PGHOST = "127.0.0.1";
  env.PGPORT = "5432";
  if (parsed.username) env.PGUSER = parsed.username;
  if (parsed.password) env.PGPASSWORD = decodeURIComponent(parsed.password);
  return env;
}

function runPg(command, args, env) {
  const result = spawnSync(command, args, { cwd: root, env, encoding: "utf8" });
  if (result.status !== 0) {
    fail(result.stderr || result.stdout || `${command} failed.`);
  }
  return result.stdout.trim();
}

function applyOne(parsed, database, sqlPath, expectedTables) {
  const env = pgEnv(parsed);
  const exists = runPg(
    "psql",
    ["-h", "127.0.0.1", "-p", "5432", "-d", "postgres", "-Atc", `SELECT 1 FROM pg_database WHERE datname = '${database}'`],
    env,
  );
  if (exists === "1") fail(`Refusing existing database ${database}.`);
  const createArgs = ["-h", "127.0.0.1", "-p", "5432", database];
  if (parsed.username) createArgs.splice(4, 0, "-U", parsed.username);
  runPg("createdb", createArgs, env);
  const current = runPg(
    "psql",
    ["-h", "127.0.0.1", "-p", "5432", "-d", database, "-v", "ON_ERROR_STOP=1", "-Atc", "SELECT current_database() || '|' || inet_server_port()"],
    env,
  );
  if (current !== `${database}|5432`) fail(`Connected database check failed for ${database}.`);
  runPg(
    "psql",
    ["-h", "127.0.0.1", "-p", "5432", "-d", database, "-v", "ON_ERROR_STOP=1", "-f", sqlPath],
    env,
  );
  const tables = runPg(
    "psql",
    ["-h", "127.0.0.1", "-p", "5432", "-d", database, "-v", "ON_ERROR_STOP=1", "-Atc", "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1"],
    env,
  ).split("\n").filter(Boolean);
  const actual = [...tables].sort();
  const expected = [...expectedTables].sort();
  if (!sameList(actual, expected)) {
    fail(`${database} tables are ${tables.join(", ")}.`);
  }
  console.log(`applied ${database} tables=${tables.length}`);
}

function main() {
  const source = readFileSync(path.join(root, "prisma", "schema.prisma"), "utf8");
  const slices = sliceSchemas(source);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(offlineEnvPath, `DATABASE_URL=${DIFF_URL}\n`);
  const discoverySchema = path.join(outDir, "discovery.prisma");
  const agentsSchema = path.join(outDir, "agents.prisma");
  const discoverySqlPath = path.join(outDir, "discovery.sql");
  const agentsSqlPath = path.join(outDir, "agents.sql");
  writeFileSync(discoverySchema, slices.discovery);
  writeFileSync(agentsSchema, slices.agents);

  const discoverySql = migrateDiff(discoverySchema);
  const agentsSql = migrateDiff(agentsSchema);
  assertSql(discoverySql, DISCOVERY_MODELS, [...AGENT_MODELS, ...SHARED_FORBIDDEN]);
  assertSql(agentsSql, AGENT_MODELS, [...DISCOVERY_MODELS, ...SHARED_FORBIDDEN]);
  writeFileSync(discoverySqlPath, discoverySql);
  writeFileSync(agentsSqlPath, agentsSql);

  const apply = process.env.PAIRFI_LOCAL_DISPOSABLE_APPLY === "1";
  console.log("DRY-RUN disposable discovery+agents");
  console.log("host 127.0.0.1 port 5432");
  console.log("createdb -h 127.0.0.1 -p 5432 pairfi_discovery");
  console.log("createdb -h 127.0.0.1 -p 5432 pairfi_agents");
  console.log(`psql -h 127.0.0.1 -p 5432 -d pairfi_discovery -v ON_ERROR_STOP=1 -f ${discoverySqlPath}`);
  console.log(`psql -h 127.0.0.1 -p 5432 -d pairfi_agents -v ON_ERROR_STOP=1 -f ${agentsSqlPath}`);
  console.log(`discovery tables: ${DISCOVERY_MODELS.join(", ")}`);
  console.log(`agents tables: ${AGENT_MODELS.join(", ")}`);
  if (!apply) {
    console.log("apply not requested");
    return;
  }
  const discoveryUrl = assertApplyUrl(process.env.DISCOVERY_DATABASE_URL, "pairfi_discovery");
  const agentsUrl = assertApplyUrl(process.env.AGENTS_DATABASE_URL, "pairfi_agents");
  if (process.env.DISCOVERY_DATABASE_URL.trim() === process.env.AGENTS_DATABASE_URL.trim()) {
    fail("Discovery and agents URLs must differ.");
  }
  if (process.env.AGENTS_DATABASE_ALLOW_REMOTE === "1") fail("AGENTS_DATABASE_ALLOW_REMOTE stays unset.");
  applyOne(discoveryUrl, "pairfi_discovery", discoverySqlPath, DISCOVERY_MODELS);
  applyOne(agentsUrl, "pairfi_agents", agentsSqlPath, AGENT_MODELS);
}

main();
