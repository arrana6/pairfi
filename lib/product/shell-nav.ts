/**
 * Primary DEXOMO shell navigation.
 *
 * Labels, hrefs, active prefixes, and visibility live here. The header, mobile
 * tab bar, footer, and product section links read this module. Chain IDs and
 * wallet network settings do not. Robinhood Chain 4663 and Robinhood Chain
 * Testnet 46630 stay defined in lib/chain/config.ts and components/terminal-ui/market-source.ts.
 *
 * Terminal href is "/" on this branch, the same value as TERMINAL_HOME_HREF.
 * The shell-nav validator locks those two together.
 */

export type ShellNavId = "terminal" | "agents" | "markets" | "launchpad" | "portfolio" | "more";

export type ShellNavItem = {
  id: ShellNavId;
  href: string;
  label: string;
  /** Shown in the mobile tab bar when the full label does not fit. */
  shortLabel: string;
  /** Longest matching prefix wins. "/" is handled only by the terminal rule. */
  activePrefixes: readonly string[];
  visible: "primary";
  /** Phone tab bar. More stays in the menu so five labels keep a 44px target at 375px. */
  mobileTab: boolean;
};

export const SHELL_NAV = [
  { id: "terminal", href: "/", label: "Terminal", shortLabel: "Terminal", activePrefixes: ["/", "/discovery"], visible: "primary", mobileTab: true },
  { id: "agents", href: "/agents", label: "Agents", shortLabel: "Agents", activePrefixes: ["/agents"], visible: "primary", mobileTab: true },
  {
    id: "markets",
    href: "/markets",
    label: "Markets",
    shortLabel: "Markets",
    activePrefixes: ["/markets", "/pairs", "/tokens", "/assets", "/narratives", "/categories", "/compare", "/analytics", "/leaderboard"],
    visible: "primary",
    mobileTab: true,
  },
  {
    id: "launchpad",
    href: "/launchpad",
    label: "Launchpad",
    shortLabel: "Launchpad",
    activePrefixes: ["/launchpad", "/launch", "/creator"],
    visible: "primary",
    mobileTab: true,
  },
  { id: "portfolio", href: "/portfolio", label: "Portfolio", shortLabel: "Portfolio", activePrefixes: ["/portfolio", "/transactions"], visible: "primary", mobileTab: true },
  { id: "more", href: "/more", label: "More", shortLabel: "More", activePrefixes: ["/more", "/docs"], visible: "primary", mobileTab: false },
] as const satisfies readonly ShellNavItem[];

/** Bottom tabs. Desktop still shows every SHELL_NAV item, including More. */
export const MOBILE_TAB_NAV = SHELL_NAV.filter((item) => item.mobileTab);

/** Deep links that stay routable and are not primary tabs. */
export const PRESERVED_ROUTES = [
  { href: "/docs", label: "Docs" },
  { href: "/discovery", label: "Discovery" },
  { href: "/launch", label: "Launch form" },
  { href: "/creator", label: "Creator" },
] as const;

export type ShellSectionState = "available" | "disabled" | "auth" | "historical" | "unavailable";

export type ShellSection = {
  id: string;
  href: string;
  label: string;
  state: ShellSectionState;
  detail: string;
};

/** Agents sections point at existing catalog routes. They do not mount the paper-agent runtime. */
export const AGENT_SECTIONS = [
  { id: "research", href: "/agents/dyor", label: "Research", state: "available", detail: "Opens the existing DYOR agent. Read-only. Blank when evidence is missing." },
  { id: "scanners", href: "/agents/pair-scout", label: "Scanners", state: "available", detail: "Opens Pair Scout. Indexed activity only. It does not sign or create a pair." },
  {
    id: "copilot",
    href: "/agents/trade-copilot",
    label: "Trade Copilot",
    state: "disabled",
    detail: "Disabled. The paper-agent draft is not copied into this shell, so this page cannot simulate a fill or request a signature.",
  },
  {
    id: "autopilot",
    href: "/agents/autonomous-trader",
    label: "Auto Pilot",
    state: "disabled",
    detail: "Disabled. Autonomous Trader is not enabled. No real-money automation and no signer.",
  },
  { id: "activity", href: "/agents/my", label: "Activity", state: "auth", detail: "Your agent runs and alerts. Sign-in is required. These are not paper positions." },
] as const satisfies readonly ShellSection[];

export const LAUNCHPAD_SECTIONS = [
  { id: "overview", href: "/launchpad#overview", label: "Overview", state: "available", detail: "What the launchpad is, and what this shell will not do." },
  { id: "create", href: "/launchpad#create", label: "Token preview", state: "disabled", detail: "Static preview. Deploy stays disabled." },
  { id: "details", href: "/launchpad#details", label: "Launch details", state: "unavailable", detail: "No launch is selected. Figures stay unknown." },
  { id: "creator", href: "/launchpad#creator", label: "Creator", state: "disabled", detail: "Dashboard preview. This page does not submit a transaction." },
] as const satisfies readonly ShellSection[];

export const MORE_SECTIONS = [
  { id: "settings", href: "/more#settings", label: "Settings", state: "unavailable", detail: "No account settings are stored in this shell." },
  { id: "docs", href: "/more#docs", label: "Docs", state: "available", detail: "Documentation stays at /docs." },
  { id: "risk", href: "/more#risk", label: "Risk", state: "available", detail: "Risk disclosures. Not a performance claim." },
  { id: "network", href: "/more#network", label: "Network", state: "available", detail: "Which chain a dataset uses. Navigation does not change the wallet." },
  { id: "support", href: "/more#support", label: "Support", state: "unavailable", detail: "No support channel is configured." },
] as const satisfies readonly ShellSection[];

export function normalizePath(pathname: string | null | undefined): string {
  if (typeof pathname !== "string") return "/";
  const bare = pathname.split("#")[0]?.split("?")[0]?.trim() ?? "";
  if (!bare) return "/";
  const withSlash = bare.startsWith("/") ? bare : `/${bare}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") || "/" : withSlash;
}

export function activeShellNav(pathname: string | null | undefined): ShellNavId | null {
  const path = normalizePath(pathname);
  if (path === "/" || path === "/discovery" || path.startsWith("/discovery/")) return "terminal";
  let best: { id: ShellNavId; length: number } | null = null;
  for (const item of SHELL_NAV) {
    for (const prefix of item.activePrefixes) {
      if (prefix === "/") continue;
      const hit = path === prefix || path.startsWith(`${prefix}/`);
      if (!hit) continue;
      if (!best || prefix.length > best.length) best = { id: item.id, length: prefix.length };
    }
  }
  return best?.id ?? null;
}

export function shellNavItem(id: ShellNavId): ShellNavItem {
  const item = SHELL_NAV.find((entry) => entry.id === id);
  if (!item) throw new Error(`Unknown shell nav id: ${id}`);
  return item;
}

/** Native market directory routes. Agents, docs, portfolio, and launchpad are not this dataset. */
export function isNativeMarketPath(pathname: string | null | undefined): boolean {
  const path = normalizePath(pathname);
  return ["/markets", "/pairs", "/tokens", "/assets"].some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
