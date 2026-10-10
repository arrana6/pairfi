type ClaimSection = {
  name: string;
  availability: string;
  reason: string | null;
  claims: string[];
};

export type WhyNowEvidence = {
  source: string;
  fact: string;
};

export type WhyNowModel = {
  status: "no-data" | "partial" | "ready";
  whatHappened: string[];
  whyItMatters: string[];
  evidence: WhyNowEvidence[];
  evidenceNote: string | null;
  confidence: string;
  risks: string[];
  invalidation: string[];
  wallets: string;
  social: string;
};

const EMPTY: WhyNowModel = {
  status: "no-data",
  whatHappened: ["No data available."],
  whyItMatters: ["PairFi is not treating this market as a setup, because no report was returned."],
  evidence: [],
  evidenceNote: "No evidence records were returned.",
  confidence: "Confidence is not available. No report was returned.",
  risks: ["No risk observation is available without a report."],
  invalidation: ["There is no report to invalidate."],
  wallets: "Wallet data unavailable.",
  social: "Social data unavailable.",
};

export function readWhyNow(payload: unknown): WhyNowModel {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return EMPTY;
  const root = payload as Record<string, unknown>;
  const sections = {
    markets: readSection(root.marketSummary, "Markets"),
    activity: readSection(root.marketActivity, "Market activity"),
    liquidity: readSection(root.liquidityActivity, "Liquidity"),
    changes: readSection(root.recentChanges, "Recent changes"),
    wallets: readSection(root.walletActivity, "Wallets"),
  };
  const social = readSocial(root.externalPresence);
  const happened = unique([
    ...sections.changes.claims,
    ...sections.activity.claims,
    ...sections.liquidity.claims,
    ...sections.markets.claims,
  ]).slice(0, 5);
  const missing = Object.values(sections)
    .filter((section) => !isOpen(section.availability))
    .map((section) => section.reason ?? `${section.name}: no data available.`);
  const evidence = readEvidence(root.evidence);
  const openCount = Object.values(sections).filter((section) => isOpen(section.availability)).length + (social.available ? 1 : 0);
  const total = Object.keys(sections).length + 1;
  const partial = missing.length > 0 && (happened.length > 0 || evidence.length > 0 || openCount > 0);
  const ready = missing.length === 0 && (happened.length > 0 || evidence.length > 0);
  return {
    status: ready ? "ready" : partial ? "partial" : "no-data",
    whatHappened: happened.length ? happened : ["No data available."],
    whyItMatters: happened.length
      ? ["These lines are observations from the indexed report. They are not a trade instruction.", ...happened.slice(0, 3)]
      : ["Nothing here is being treated as a setup, because the report did not return a supporting change."],
    evidence: evidence.slice(0, 5),
    evidenceNote: evidence.length === 0 ? "No evidence records were returned." : evidence.length > 5 ? `Showing 5 of ${evidence.length} evidence records.` : null,
    confidence: `Evidence completeness: ${openCount} of ${total} sections returned data. This describes coverage, not a trade recommendation.`,
    risks: riskLines(sections.wallets, sections.liquidity, social, root.walletActivity),
    invalidation: invalidationLines(sections.changes, Boolean(happened.length)),
    wallets: walletLine(sections.wallets, root.walletActivity),
    social: social.line,
  };
}

function readSection(value: unknown, name: string): ClaimSection {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { name, availability: "missing", reason: `${name}: no data available.`, claims: [] };
  }
  const row = value as Record<string, unknown>;
  const availability = typeof row.availability === "string" ? row.availability : "missing";
  const reason = typeof row.unavailableReason === "string" && row.unavailableReason.trim() ? row.unavailableReason.trim() : null;
  const claims = isOpen(availability) ? readClaims(row.claims) : [];
  return {
    name,
    availability,
    reason: isOpen(availability) ? null : reason ?? `${name}: no data available.`,
    claims,
  };
}

function readClaims(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const text = (item as { text?: unknown }).text;
    return typeof text === "string" && text.trim() ? [text.trim()] : [];
  });
}

function readEvidence(value: unknown): WhyNowEvidence[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { sourceName?: unknown; rawFact?: unknown };
    if (typeof row.rawFact !== "string" || !row.rawFact.trim()) return [];
    return [{ source: typeof row.sourceName === "string" && row.sourceName.trim() ? row.sourceName.trim() : "Source", fact: row.rawFact.trim() }];
  });
}

function readSocial(value: unknown): { available: boolean; line: string } {
  const entry = value && typeof value === "object" ? (value as { x?: unknown }).x : null;
  if (!entry || typeof entry !== "object") return { available: false, line: "Social data unavailable." };
  const row = entry as { availability?: unknown; reason?: unknown };
  if (row.availability === "available") return { available: true, line: "A social source returned for this token. PairFi still has no social signal an agent can watch." };
  const reason = typeof row.reason === "string" && row.reason.trim() ? row.reason.trim() : "Social data unavailable.";
  return { available: false, line: reason };
}

function walletLine(section: ClaimSection, raw: unknown): string {
  if (!isOpen(section.availability)) return section.reason ?? "Wallet data unavailable.";
  const row = raw && typeof raw === "object" ? (raw as { largeBuyerCount?: unknown; largeSellerCount?: unknown }) : {};
  const buyers = countOrNull(row.largeBuyerCount);
  const sellers = countOrNull(row.largeSellerCount);
  if (buyers == null && sellers == null) return "Wallet data unavailable.";
  const parts = [
    buyers == null ? null : `Observed large buying wallets: ${buyers}.`,
    sellers == null ? null : `Observed large selling wallets: ${sellers}.`,
  ].filter((part): part is string => part != null);
  return parts.join(" ");
}

function riskLines(
  wallets: ClaimSection,
  liquidity: ClaimSection,
  social: { line: string },
  rawWallets: unknown,
): string[] {
  const lines: string[] = [];
  if (!isOpen(wallets.availability)) lines.push("Wallet data unavailable.");
  else lines.push(walletLine(wallets, rawWallets));
  if (!isOpen(liquidity.availability)) lines.push("Liquidity data is unavailable, so a liquidity change cannot be confirmed.");
  lines.push(social.line);
  lines.push("No risk score is available.");
  return unique(lines);
}

function invalidationLines(changes: ClaimSection, hasClaims: boolean): string[] {
  const lines = ["This read is replaced when a newer report is loaded for this token."];
  if (!isOpen(changes.availability)) lines.push("A window comparison that could invalidate this read is unavailable.");
  else if (!hasClaims) lines.push("The latest window did not return a change that this read can rely on.");
  return lines;
}

function isOpen(availability: string): boolean {
  return availability === "available" || availability === "partial";
}

function countOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function unique(lines: string[]): string[] {
  return [...new Set(lines)];
}
