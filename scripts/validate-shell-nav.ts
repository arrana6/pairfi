/**
 * Shell navigation contract. No network, no wallet, no chain-id edits.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TERMINAL_CHAIN_ID, NATIVE_CHAIN_ID, TERMINAL_HOME_HREF } from "../components/terminal-ui/market-source";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "../lib/chain/config";
import { AGENT_SECTIONS, LAUNCHPAD_SECTIONS, MOBILE_TAB_NAV, MORE_SECTIONS, SHELL_NAV, activeShellNav, isNativeMarketPath } from "../lib/product/shell-nav";

assert.equal(TERMINAL_CHAIN_ID, 4663);
assert.equal(NATIVE_CHAIN_ID, 46630);
assert.equal(ROBINHOOD_CHAIN_ID, 4663);
assert.equal(ROBINHOOD_TESTNET_CHAIN_ID, 46630);
assert.equal(TERMINAL_HOME_HREF, "/");
assert.equal(SHELL_NAV.find((item) => item.id === "terminal")?.href, TERMINAL_HOME_HREF);
assert.deepEqual(MOBILE_TAB_NAV.map((item) => item.id), ["terminal", "agents", "markets", "launchpad", "portfolio"]);
assert.equal(SHELL_NAV.find((item) => item.id === "more")?.mobileTab, false);

assert.deepEqual(
  SHELL_NAV.map((item) => [item.label, item.href]),
  [
    ["Terminal", "/"],
    ["Agents", "/agents"],
    ["Markets", "/markets"],
    ["Launchpad", "/launchpad"],
    ["Portfolio", "/portfolio"],
    ["More", "/more"],
  ],
);

const cases: [string, string | null][] = [
  ["/", "terminal"],
  ["/discovery", "terminal"],
  ["/discovery/markets/4663/uniswap-v3/0xabc", "terminal"],
  ["/agents", "agents"],
  ["/agents/dyor", "agents"],
  ["/agents/trade-copilot", "agents"],
  ["/markets", "markets"],
  ["/markets?type=CRYPTO", "markets"],
  ["/pairs/abc", "markets"],
  ["/launchpad", "launchpad"],
  ["/launchpad#create", "launchpad"],
  ["/launch", "launchpad"],
  ["/creator", "launchpad"],
  ["/portfolio", "portfolio"],
  ["/transactions", "portfolio"],
  ["/more", "more"],
  ["/docs", "more"],
  ["/docs#risks", "more"],
  ["/admin", null],
];
for (const [path, expected] of cases) assert.equal(activeShellNav(path), expected, path);

assert.equal(isNativeMarketPath("/markets"), true);
assert.equal(isNativeMarketPath("/agents"), false);
assert.equal(isNativeMarketPath("/docs"), false);
assert.equal(isNativeMarketPath("/portfolio"), false);
assert.equal(isNativeMarketPath("/launchpad"), false);
assert.equal(activeShellNav("/agents"), "agents", "agents must not inherit the native-market active state");

assert.deepEqual(AGENT_SECTIONS.map((section) => section.label), ["Research", "Scanners", "Trade Copilot", "Auto Pilot", "Activity"]);
assert.equal(AGENT_SECTIONS.find((section) => section.id === "copilot")?.state, "disabled");
assert.equal(AGENT_SECTIONS.find((section) => section.id === "autopilot")?.state, "disabled");
assert.ok(LAUNCHPAD_SECTIONS.every((section) => section.href.startsWith("/launchpad#")));
assert.ok(MORE_SECTIONS.some((section) => section.id === "network"));

const header = readFileSync(new URL("../components/site-header.tsx", import.meta.url), "utf8");
const launchpad = readFileSync(new URL("../app/(public)/launchpad/page.tsx", import.meta.url), "utf8");
const more = readFileSync(new URL("../app/(public)/more/page.tsx", import.meta.url), "utf8");
assert.doesNotMatch(header, /MarketSourceSwitch|useSwitchChain|switchChain/);
assert.doesNotMatch(launchpad, /writeContract|LaunchWizard|sendTransaction/);
assert.match(launchpad, /Deploy token/);
assert.match(launchpad, /disabled/);
assert.match(more, /does not switch the connected wallet/);
assert.match(more, /ROBINHOOD_CHAIN_ID/);
assert.match(more, /ROBINHOOD_TESTNET_CHAIN_ID/);
assert.doesNotMatch(more, /useSwitchChain|switchChain/);

console.log("validate-shell-nav: ok");
