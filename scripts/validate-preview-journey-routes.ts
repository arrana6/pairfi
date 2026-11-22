/**
 * Preview journey route presence and honesty markers.
 * Reads source files only. No network, socket, database, ingest, or chain writes.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(process.cwd());
const failures: string[] = [];

function read(rel: string): string {
  const path = resolve(ROOT, rel);
  if (!existsSync(path)) {
    failures.push(`missing file: ${rel}`);
    return "";
  }
  return readFileSync(path, "utf8");
}

function requireIncludes(rel: string, source: string, needle: string) {
  if (!source.includes(needle)) failures.push(`${rel} missing ${needle}`);
}

const routes = [
  "app/(public)/page.tsx",
  "app/(public)/discovery/page.tsx",
  "app/(public)/agents/page.tsx",
  "app/(public)/launch/page.tsx",
  "app/(public)/markets/page.tsx",
  "app/(public)/discovery/watchlist/page.tsx",
  "app/(public)/discovery/compare/page.tsx",
  "app/(public)/compare/page.tsx",
  "app/api/discovery/status/route.ts",
  "app/api/discovery/markets/route.ts",
  "app/api/agents/definitions/route.ts",
  "app/api/agents/my/route.ts",
];

for (const rel of routes) read(rel);

const home = read("components/home-view.tsx");
if (home) {
  requireIncludes("components/home-view.tsx", home, "TERMINAL_HOME_HREF");
  requireIncludes("components/home-view.tsx", home, 'href="/agents"');
}

const homeHref = read("components/terminal-ui/market-source.ts");
if (homeHref) {
  requireIncludes(
    "components/terminal-ui/market-source.ts",
    homeHref,
    'export const TERMINAL_HOME_HREF: string = "/discovery"',
  );
}

const discovery = read("app/(public)/discovery/page.tsx");
if (discovery) requireIncludes("app/(public)/discovery/page.tsx", discovery, "indexingEmpty");

const screener = read("components/terminal/market-screener.tsx");
if (screener) {
  requireIncludes(
    "components/terminal/market-screener.tsx",
    screener,
    "An empty list means not indexed yet, not that none exist on chain 4663.",
  );
}

const watchlist = read("app/(public)/discovery/watchlist/page.tsx");
if (watchlist) {
  requireIncludes("app/(public)/discovery/watchlist/page.tsx", watchlist, "No saved markets");
  requireIncludes("app/(public)/discovery/watchlist/page.tsx", watchlist, "Nothing was invented.");
}

const compare = read("components/terminal/market-compare.tsx");
if (compare) {
  requireIncludes("components/terminal/market-compare.tsx", compare, "No markets were invented.");
}

const agents = read("app/(public)/agents/page.tsx");
if (agents) {
  requireIncludes("app/(public)/agents/page.tsx", agents, "Trade Copilot and Autonomous Trader are not available in V1.");
  requireIncludes("app/(public)/agents/page.tsx", agents, "Execute stays locked.");
}

const status = read("app/api/discovery/status/route.ts");
if (status) requireIncludes("app/api/discovery/status/route.ts", status, "503");

const marketsApi = read("app/api/discovery/markets/route.ts");
if (marketsApi) requireIncludes("app/api/discovery/markets/route.ts", marketsApi, "503");

const definitions = read("app/api/agents/definitions/route.ts");
if (definitions) requireIncludes("app/api/agents/definitions/route.ts", definitions, "Sign in required.");

const myAgents = read("app/api/agents/my/route.ts");
if (myAgents) requireIncludes("app/api/agents/my/route.ts", myAgents, "Sign in required.");

if (failures.length > 0) {
  for (const line of failures) console.error(line);
  process.exit(1);
}

console.log("validate-preview-journey-routes: PASS (source only, no socket)");
