/**
 * Preview product-journey link checks. Reads source files only.
 * No network, database, ingest, or chain writes.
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

function requireMatch(rel: string, source: string, pattern: RegExp, label: string) {
  if (source && !pattern.test(source)) failures.push(`${rel} missing ${label}`);
}

const marketsRel = "app/(public)/markets/page.tsx";
const markets = read(marketsRel);
if (markets) {
  for (const href of ["/launch", "/agents/pair-builder", "/creator", "/analytics", "/pairs"]) {
    requireIncludes(marketsRel, markets, href);
  }
}

const analyticsRel = "app/(public)/analytics/page.tsx";
const analytics = read(analyticsRel);
if (analytics) {
  for (const href of ["/markets", "/pairs", "/portfolio"]) {
    requireIncludes(analyticsRel, analytics, href);
  }
}

const portfolioRel = "app/(public)/portfolio/page.tsx";
const portfolio = read(portfolioRel);
if (portfolio) {
  for (const href of ["/markets", "/launch"]) {
    requireIncludes(portfolioRel, portfolio, href);
  }
}

const docsRel = "components/public-docs.tsx";
const docs = read(docsRel);
if (docs) {
  requireIncludes(docsRel, docs, 'id="terminal"');
  requireMatch(docsRel, docs, /not part of public V1|not active V1 functionality/, "/not part of public V1|not active V1 functionality/");
}

const checklistRel = "docs/market-terminal/PREVIEW-PRODUCT-JOURNEY-CHECKLIST.md";
const checklist = read(checklistRel);
if (checklist) {
  requireIncludes(checklistRel, checklist, "/discovery");
  requireMatch(checklistRel, checklist, /do not[\s\S]{0,120}ingest/i, '"do not" ingest');
}

if (failures.length > 0) {
  for (const line of failures) console.error(line);
  process.exit(1);
}

console.log("validate-preview-journey-links: PASS");
