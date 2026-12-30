/**
 * Agentic Terminal local smoke (no DB socket, no long-lived worker process).
 * Proves hub hunters, IntelligenceSlot hunter wiring, create deep-links, and worker entry exist.
 *
 * Run: node --import tsx scripts/validate-agentic-terminal-smoke.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_TEMPLATES } from "../lib/agents/definitions/templates";
import { startAgentWorker } from "./agents/worker";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

function main() {
  const directory = read("components/agents/agents-directory.tsx");
  assert.match(directory, /data-agentic-terminal="hub"/);
  assert.match(directory, /Watchers &amp; Hunters|Watchers & Hunters/);
  assert.match(directory, /data-agentic-section="hunters"/);
  assert.match(directory, /data-hunter-card=\{hunter\.id\}/);
  assert.match(directory, /data-hunter-card="custom"/);
  for (const id of ["new-launch-hunter", "whale-watcher", "momentum-scout", "rwa-scout", "pair-hunter"]) {
    assert.ok(
      AGENT_TEMPLATES.some((t) => t.id === id),
      `template ${id} missing`,
    );
    assert.match(directory, new RegExp(`create\\?template=.*${id}|encodeURIComponent\\(hunter\\.id\\)`));
  }

  const createPage = read("app/(public)/agents/create/page.tsx");
  assert.match(createPage, /searchParams/);
  assert.match(createPage, /template/);
  assert.match(createPage, /marketKey/);

  const hunters = read("components/terminal/hunter-panels.tsx");
  assert.match(hunters, /data-hunter-panels/);
  assert.match(hunters, /\/agents\/create\?template=/);

  const experience = read("components/terminal/market-experience.tsx");
  assert.match(experience, /HunterPanels/);

  const command = read("components/terminal/market-command.tsx");
  assert.match(command, /IntelligenceSlot/);
  assert.match(command, /windows=\{windows\}/);
  assert.match(command, /freshness=\{freshness\}/);

  const workspace = read("components/terminal/market-workspace.tsx");
  assert.doesNotMatch(workspace, /from ["']@\/components\/terminal\/intelligence-slot["']/);
  assert.match(workspace, /windows=\{windows\}/);
  assert.match(workspace, /freshness=\{freshness\}/);

  assert.ok(AGENT_TEMPLATES.some((t) => t.id === "new-launch-hunter"));
  assert.equal(typeof startAgentWorker, "function");

  // Local worker smoke: construct + stop without opening Postgres when URL unset.
  const prev = process.env.AGENTS_DATABASE_URL;
  delete process.env.AGENTS_DATABASE_URL;
  assert.throws(() => startAgentWorker({ pollMs: 60_000 }), /AGENTS_DATABASE_URL/);
  if (prev !== undefined) process.env.AGENTS_DATABASE_URL = prev;

  console.log("PASS agentic terminal hub, hunter panels, create deep-links, worker entry smoke");
}

main();
