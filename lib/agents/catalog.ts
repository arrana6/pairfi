/**
 * PairFi Agents catalog.
 * Roadmap agents are explanatory UI only: they must not prepare or send transactions.
 */

export type AgentStatus = "live" | "coming-soon" | "coming-later";

export type AgentLink = {
  href: string;
  label: string;
};

type AgentBase = {
  slug: string;
  name: string;
  summary: string;
  /** Literal false. There is no execution path in this catalog. */
  canExecute: false;
  canPrepareTransaction: false;
};

export type LiveAgent = AgentBase & {
  status: "live";
  statusLabel: "Live";
  section: "live";
  explanation: string;
  points: readonly string[];
  continueTo: AgentLink;
};

export type TradeCopilotAgent = AgentBase & {
  status: "coming-soon";
  statusLabel: "Coming Soon";
  section: "roadmap";
  description: string;
  explanation: string;
  approvalStatement: string;
  willDo: readonly string[];
  staysInControl: readonly string[];
  futureFlow: readonly string[];
  preview: {
    label: "Preview";
    disclaimer: string;
    title: string;
    suggestionLabel: string;
    suggestion: string;
    why: readonly string[];
    fields: readonly (readonly [string, string])[];
    futureControlsNote: string;
  };
};

export type AutonomousTraderAgent = AgentBase & {
  status: "coming-later";
  statusLabel: "Coming Later";
  section: "roadmap";
  description: string;
  explanation: string;
  designedFor: string;
  permissionStatement: string;
  notEnabledStatement: string;
  accessStatement: string;
  safeguards: readonly string[];
  futureFlow: readonly string[];
};

export type Agent = LiveAgent | TradeCopilotAgent | AutonomousTraderAgent;

export const LIVE_AGENTS = [
  {
    slug: "pair-scout",
    name: "Pair Scout",
    status: "live",
    statusLabel: "Live",
    section: "live",
    summary: "Find pair opportunities.",
    explanation:
      "Pair Scout reads indexed PairFi volume and trades, then suggests another active quote. It does not invent a pair when that data is missing, and it does not sign.",
    points: [
      "Use PairFi volume, trade count, and buy/sell activity",
      "Show an external stock trend only when that provider responds",
      "Mark the idea not eligible until the primary market is graduated",
    ],
    continueTo: { href: "/discovery", label: "Open Discovery Terminal" },
    canExecute: false,
    canPrepareTransaction: false,
  },
  {
    slug: "dyor",
    name: "DYOR Agent",
    status: "live",
    statusLabel: "Live",
    section: "live",
    summary: "Research tokens, pairs and market activity.",
    explanation:
      "DYOR Agent reuses PairFi's evidence-backed research report. It is read-only, and it leaves a section blank when the underlying data is missing.",
    points: [
      "Research a PairFi token, pair, or Pair Scout suggestion",
      "Show the existing DYOR facts for markets, trades, liquidity, and the creator",
      "This agent does not sign or create a pair",
    ],
    continueTo: { href: "/discovery", label: "Open Discovery Terminal" },
    canExecute: false,
    canPrepareTransaction: false,
  },
  {
    slug: "pair-builder",
    name: "Pair Builder",
    status: "live",
    statusLabel: "Live",
    section: "live",
    summary: "Check eligibility and prepare new PairFi markets.",
    explanation:
      "Pair Builder checks whether a PairFi token and quote can use the existing secondary-pair flow. It does not sign, hold seed tokens, or submit a transaction.",
    points: [
      "Read graduation, quote, seed, fee, and balance requirements from the chain",
      "Send eligible proposals through admin review before the creator signs",
      "Open the existing secondary-pair screen only after those checks pass",
    ],
    continueTo: { href: "/creator", label: "Open Creator Dashboard" },
    canExecute: false,
    canPrepareTransaction: false,
  },
] as const satisfies readonly LiveAgent[];

export const TRADE_COPILOT = {
  slug: "trade-copilot",
  name: "Trade Copilot",
  status: "coming-soon",
  statusLabel: "Coming Soon",
  section: "roadmap",
  summary: "AI trade suggestions with approval before every transaction.",
  description: "Get AI-generated trade suggestions with explicit approval before every trade.",
  explanation:
    "Trade Copilot will analyze PairFi markets and prepare suggested trades, but the user remains in control. Every trade will require explicit user review and approval before anything is submitted.",
  approvalStatement: "Trade Copilot will not trade without user approval.",
  willDo: [
    "Monitor PairFi market opportunities",
    "Suggest potential Buy/Sell actions",
    "Explain why a trade is suggested",
    "Show estimated transaction information",
    "Wait for explicit user approval",
  ],
  staysInControl: ["Whether to trade", "Trade size", "Wallet signature", "Final transaction approval"],
  futureFlow: ["AI suggests", "User reviews", "User approves", "Wallet signs", "Transaction executes"],
  preview: {
    label: "Preview",
    disclaimer: "Example only. This is not a live recommendation, and nothing here can be submitted.",
    title: "PairFi Trade Copilot",
    suggestionLabel: "Suggested trade",
    suggestion: "Buy $250 of TOKEN",
    why: [
      "Rising trading volume",
      "Positive market momentum",
      "Liquidity sufficient",
      "Market still within configured risk limits",
    ],
    fields: [
      ["Trade amount", "Example: $250"],
      ["Selected pair", "Example: TOKEN"],
      ["Estimated output", "Shown before approval"],
      ["Slippage", "Shown before approval"],
      ["Rationale", "Included with every suggestion"],
      ["Market conditions", "Included with every suggestion"],
      ["Risk notes", "Included with every suggestion"],
      ["Transaction preview", "Shown before approval"],
    ],
    futureControlsNote: "A later release can offer Review Trade, then Approve & Submit. Those controls are not available in V1.",
  },
  canExecute: false,
  canPrepareTransaction: false,
} as const satisfies TradeCopilotAgent;

export const AUTONOMOUS_TRADER = {
  slug: "autonomous-trader",
  name: "Autonomous Trader",
  status: "coming-later",
  statusLabel: "Coming Later",
  section: "roadmap",
  summary: "Automated trading within strict permissions you define.",
  description: "Automated trading within strict permissions and limits defined by the user.",
  explanation:
    "Autonomous Trader is intended for a later PairFi release after Trade Copilot has matured. Users will explicitly define what the agent is allowed to do.",
  designedFor: "Automated strategy execution within permissions chosen by the user.",
  permissionStatement: "Operate within permissions you define.",
  notEnabledStatement: "Autonomous Trader is not enabled in PairFi V1.",
  accessStatement: "Autonomous Trader will never have unrestricted access to your wallet.",
  safeguards: [
    "Maximum trade size",
    "Maximum daily spend",
    "Approved tokens and pairs only",
    "Maximum slippage",
    "Maximum open exposure",
    "Stop-loss and risk limits",
    "Permitted trading hours if supported",
    "Pause anytime",
    "Revoke permissions",
    "Emergency kill switch",
  ],
  futureFlow: [
    "User",
    "Defines limits",
    "Reviews permissions",
    "Enables strategy",
    "Agent operates only inside those limits",
    "User can pause or revoke at any time",
  ],
  canExecute: false,
  canPrepareTransaction: false,
} as const satisfies AutonomousTraderAgent;

export const AGENTS = [LIVE_AGENTS[0], LIVE_AGENTS[1], LIVE_AGENTS[2], TRADE_COPILOT, AUTONOMOUS_TRADER] as const;

export const AGENT_PROGRESSION = [
  { phase: "Discover", slug: "pair-scout" },
  { phase: "Research", slug: "dyor" },
  { phase: "Create", slug: "pair-builder" },
  { phase: "Trade with approval", slug: "trade-copilot" },
  { phase: "Automate with limits", slug: "autonomous-trader" },
] as const;

const AGENTS_BY_SLUG = new Map<string, Agent>(AGENTS.map((agent) => [agent.slug, agent]));

export function getAgent(slug: string): Agent | undefined {
  return AGENTS_BY_SLUG.get(slug);
}

export function agentHref(slug: string): string {
  return `/agents/${slug}`;
}

export const LIVE_AGENT_LIST: readonly LiveAgent[] = LIVE_AGENTS;
export const ROADMAP_AGENTS = [TRADE_COPILOT, AUTONOMOUS_TRADER] as const;
