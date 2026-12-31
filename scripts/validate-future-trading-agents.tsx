import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentDetail } from "../components/agents/agent-detail";
import { AgentsDirectory } from "../components/agents/agents-directory";
import { AGENTS, AUTONOMOUS_TRADER, LIVE_AGENTS, TRADE_COPILOT, getAgent } from "../lib/agents/catalog";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function html(node: React.ReactElement) {
  return renderToStaticMarkup(node);
}

function visibleStatus(markup: string, status: string) {
  const match = markup.match(new RegExp(`data-agent-status="${status}"[\\s\\S]*?</span>`));
  assert.ok(match, `missing visible status ${status}`);
  return match[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function interactiveControls(markup: string) {
  return [...markup.matchAll(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/gi)].map((match) => ({
    tag: match[1].toLowerCase(),
    attrs: match[2],
    text: match[3].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    disabled: /\bdisabled\b/.test(match[2]),
  }));
}

const TRADING_CTA = /^(buy|sell|approve trade|submit trade|approve & submit)$/i;

function enabledTradingCtas(markup: string) {
  return interactiveControls(markup).filter((control) => TRADING_CTA.test(control.text) && !control.disabled);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const directory = html(<AgentsDirectory />);
const copilot = html(<AgentDetail agent={TRADE_COPILOT} />);
const trader = html(<AgentDetail agent={AUTONOMOUS_TRADER} />);
const livePages = LIVE_AGENTS.map((agent) => html(<AgentDetail agent={agent} />));

for (const name of ["Pair Scout", "Pair Builder", "DYOR Agent", "Trade Copilot", "Autonomous Trader"]) {
  assert.ok(directory.includes(name), name);
}
assert.match(visibleStatus(directory, "coming-soon"), /Coming Soon/);
assert.match(visibleStatus(directory, "coming-later"), /Coming Later/);
assert.match(visibleStatus(copilot, "coming-soon"), /Coming Soon/);
assert.match(visibleStatus(trader, "coming-later"), /Coming Later/);
assert.match(directory, /Discover markets\. Track wallets\. Create strategies/);
assert.match(directory, /execute stays locked|Execution stays locked|Observe-only/i);
assert.doesNotMatch(directory, /Discover\. Research\. Create\. Trade\./);
assert.match(directory, /Trade with approval/);
assert.match(directory, /Automate with limits/);
assert.match(directory, /grid-cols-1/);
assert.match(directory, /data-agent-layout="stack-until-md"/);
assert.match(directory, /data-agent-layout="stack-until-lg"/);
assert.doesNotMatch(directory, /group-hover:/);

for (const slug of ["pair-scout", "pair-builder", "dyor"]) {
  assert.match(directory, new RegExp(`data-agent-card="${slug}"[^>]*href="/agents/${slug}"|href="/agents/${slug}"[^>]*data-agent-card="${slug}"`));
  assert.match(directory, new RegExp(`data-agent-card="${slug}"[\\s\\S]*?Open Agent`));
}

assert.match(copilot, /What it will do/);
assert.match(copilot, /What stays in your control/);
assert.match(copilot, /Trade Copilot will not trade without user approval/);
assert.match(copilot, /AI suggests/);
assert.match(copilot, /Wallet signs/);
assert.match(copilot, /data-preview="example"/);
assert.match(copilot, /Example only/);
assert.match(copilot, /Buy \$250 of TOKEN/);
assert.match(copilot, /data-agent-cta="coming-soon"[^>]*disabled|disabled[^>]*data-agent-cta="coming-soon"/);
assert.match(copilot, />Coming Soon</);

assert.match(trader, /What it is designed for/);
assert.match(trader, /Operate within permissions you define/);
assert.match(trader, /Autonomous Trader is not enabled in DEXOMO V1/);
assert.match(trader, /never have unrestricted access to your wallet/);
assert.match(trader, /Pause anytime/);
assert.match(trader, /Revoke permissions/);
assert.match(trader, /Emergency kill switch/);
assert.match(trader, /pause or revoke/i);
assert.match(trader, /data-agent-cta="coming-later"[^>]*disabled|disabled[^>]*data-agent-cta="coming-later"/);
assert.match(trader, />Coming Later</);
assert.doesNotMatch(trader, /data-preview="example"/);

for (const markup of [directory, copilot, trader]) {
  assert.deepEqual(enabledTradingCtas(markup), []);
  assert.doesNotMatch(markup, /Give AI your wallet|AI controls your funds|seed phrase|private key/i);
  assert.doesNotMatch(markup, /<form\b|<input\b|<textarea\b/);
}
for (const markup of livePages) {
  assert.deepEqual(enabledTradingCtas(markup), []);
  assert.doesNotMatch(markup, /Give AI your wallet|AI controls your funds|seed phrase|private key/i);
}

for (const markup of [copilot, trader]) {
  const buttons = interactiveControls(markup).filter((control) => control.tag === "button");
  assert.ok(buttons.length > 0);
  assert.ok(buttons.every((control) => control.disabled));
  assert.ok(buttons.every((control) => control.text === "Coming Soon" || control.text === "Coming Later"));
}

assert.equal(directory.includes("<button"), false);
assert.equal(TRADE_COPILOT.canExecute, false);
assert.equal(TRADE_COPILOT.canPrepareTransaction, false);
assert.equal(AUTONOMOUS_TRADER.canExecute, false);
assert.equal(AUTONOMOUS_TRADER.canPrepareTransaction, false);
assert.ok(AGENTS.every((agent) => agent.canExecute === false && agent.canPrepareTransaction === false));

for (const [agent, page] of LIVE_AGENTS.map((agent, index) => [agent, livePages[index]] as const)) {
  assert.match(page, new RegExp(agent.name));
  assert.match(page, /Live/);
  assert.match(page, new RegExp(`href="${agent.continueTo.href}"`));
  assert.equal(getAgent(agent.slug)?.status, "live");
}
assert.match(livePages[0], /href="\/discovery"/);
assert.match(livePages[1], /href="\/discovery"/);
assert.match(livePages[2], /href="\/creator"/);
assert.doesNotMatch(livePages.join("\n"), /Instant Pair|Create Pair|\/create-pair/);

const header = readFileSync(path.join(root, "components/site-header.tsx"), "utf8");
const footer = readFileSync(path.join(root, "components/site-footer.tsx"), "utf8");
const shellNav = readFileSync(path.join(root, "lib/product/shell-nav.ts"), "utf8");
assert.match(shellNav, /href: "\/agents", label: "Agents"/);
assert.match(header, /SHELL_NAV/);
assert.doesNotMatch(header, /Trade Copilot|Autonomous Trader/);
assert.match(footer, /SHELL_NAV/);
assert.match(footer, /\/docs/);
assert.match(shellNav, /label: "Terminal"/);
assert.match(shellNav, /href: "\/agents"/);
assert.doesNotMatch(footer, /Trade Copilot|Autonomous Trader/);

const home = readFileSync(path.join(root, "components/home-view.tsx"), "utf8");
assert.doesNotMatch(home, /Trade Copilot|Autonomous Trader/);

const sourceRoots = ["components/agents", "lib/agents", "app/(public)/agents"].map((dir) => path.join(root, dir));
const sources = sourceRoots.flatMap((dir) => walk(dir)).filter((file) => /\.(ts|tsx)$/.test(file));
const executionBan = [
  /writeContract/,
  /sendTransaction/,
  /useWriteContract/,
  /useSendTransaction/,
  /useTransaction\b/,
  /privateKey/,
  /mnemonic/,
  /seed phrase/i,
  /sessionKey/,
  /smart account/i,
];
const roadmapBan = [
  /prepareTransaction/,
  /from ["']wagmi["']/,
  /from ["']viem["']/,
  /fetch\(/,
  /\/api\//,
  /BondingCurve/,
  /launchSecondaryPair/,
  /FeeManager/,
  /Factory/,
];
for (const file of sources) {
  const source = readFileSync(file, "utf8");
  const live = file.includes(`${path.sep}live${path.sep}`);
  // Same-origin observe-only UI may call Agents APIs (feedback, notifications, my-agents).
  const allowSameOriginFetch =
    file.endsWith(`${path.sep}suggestion-feedback.tsx`) ||
    file.includes(`${path.sep}definitions${path.sep}`) ||
    file.includes(`${path.sep}notifications${path.sep}`);
  for (const pattern of executionBan) assert.doesNotMatch(source, pattern, `${file} matched ${pattern}`);
  if (file.endsWith(`${path.sep}create-draft-store.ts`)) {
    assert.match(source, /private\[\\s_-\]\*key/, "create drafts must still reject signing-material labels");
    assert.match(source, /Bearer\\s/, "create drafts must still reject bearer tokens");
    assert.match(source, /postgres/, "create drafts must still reject database URLs");
  }
  if (!live) {
    for (const pattern of roadmapBan) {
      if (allowSameOriginFetch && (pattern.source === "fetch\\(" || pattern.source === "\\/api\\/")) continue;
      assert.doesNotMatch(source, pattern, `${file} matched ${pattern}`);
    }
  }
  if (!file.endsWith(`${path.sep}strategy.ts`) && !file.endsWith(`${path.sep}chain-reader.ts`)) {
    assert.doesNotMatch(source, /launchSecondaryPair/, `${file} must not name launchSecondaryPair`);
  }
}

const changed = execSync("git diff --name-only HEAD && git ls-files --others --exclude-standard", {
  cwd: root,
  encoding: "utf8",
})
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean);
const forbiddenChange = /^(contracts\/|components\/trading-panel|components\/wallet-button|components\/launch-|app\/\(public\)\/launch\/|app\/\(public\)\/portfolio|app\/admin|hooks\/use-transaction|lib\/chain)/;
for (const file of changed) assert.doesNotMatch(file, forbiddenChange, file);

console.log("future trading agents UI: ok");
console.log(`checked ${sources.length} agent source files and ${changed.length} changed files`);
