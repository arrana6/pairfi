"use client";

import { useState } from "react";
import { activeChain } from "@/lib/chain/config";
import { DYOR_MODE, dyorMissingContext, dyorResearchChain, type DyorContext } from "@/lib/agents/live/dyor/context";
import { isAgentAddress, normalizeAgentAddress } from "@/lib/agents/live/types";
import { readAgentErrorResponse } from "@/lib/agents/visible-error";

type Availability = "available" | "not_available" | "unavailable" | string;

type DyorReport = {
  tokenAddress: string;
  generatedAt: string;
  tokenIdentity: { name: string | null; symbol: string | null; claims: { text: string }[]; availability: Availability; unavailableReason?: string };
  marketSummary: { availability: Availability; unavailableReason?: string; claims: { text: string }[]; marketCount: number };
  marketActivity: { availability: Availability; unavailableReason?: string; tradeCount?: number | null; swapCount: number | null; buyCount: number | null; sellCount: number | null };
  liquidityActivity: { availability: Availability; unavailableReason?: string; claims: { text: string }[] };
  developerActivity: { availability: Availability; unavailableReason?: string; claims: { text: string }[] };
  dataAvailability: Record<string, Availability | Record<string, Availability>>;
};

export function DyorAgentPanel({ context }: { context: DyorContext }) {
  const researchChain = dyorResearchChain(activeChain.id);
  const [address, setAddress] = useState(context.baseToken ?? "");
  const [report, setReport] = useState<DyorReport | null>(null);
  const [message, setMessage] = useState<string | null>(dyorMissingContext({ ...context, baseToken: context.baseToken }));
  const [loading, setLoading] = useState(false);

  const research = async (token: string) => {
    const normalized = normalizeAgentAddress(token);
    if (!normalized || !isAgentAddress(normalized)) {
      setReport(null);
      setMessage("Token contract address is missing. DYOR will not invent a report.");
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/intel/dyor/${researchChain.chainId}/${normalized}`);
      if (!response.ok) throw new Error(await readAgentErrorResponse(response, "DYOR is unavailable."));
      setReport((await response.json()) as DyorReport);
    } catch (err) {
      setReport(null);
      setMessage(err instanceof Error ? err.message : "DYOR is unavailable. DEXOMO stays usable.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="space-y-4" aria-label="DYOR Agent" data-agent-live="dyor" data-dyor-mode={DYOR_MODE}>
      <p className="text-sm text-muted-foreground">DYOR Agent is read-only. It researches a token or suggested pair and does not create, sign, or block a pair.</p>
      {researchChain.notice ? <p className="text-sm text-amber-200">{researchChain.notice}</p> : null}
      <ContextLine context={context} />
      <label className="block text-sm">
        Token contract
        <input className="mt-1 h-9 w-full rounded-md border bg-transparent px-2" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="0x…" />
      </label>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={() => void research(address)}>
        {loading ? "Researching…" : "Research"}
      </button>
      {message ? <p className="text-sm text-amber-200">{message}</p> : null}
      {report ? <ReportView report={report} /> : null}
    </section>
  );
}

function ContextLine({ context }: { context: DyorContext }) {
  const parts = [
    context.baseToken ? `Base ${context.baseToken}` : null,
    context.quoteAsset ? `Quote ${context.quoteAsset}` : null,
    context.pairId ? `Pair ${context.pairId}` : null,
    context.proposalId ? `Proposal ${context.proposalId}` : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return <p className="text-xs text-muted-foreground">{parts.join(" · ")}</p>;
}

function ReportView({ report }: { report: DyorReport }) {
  const missing = missingSections(report);
  return (
    <div className="space-y-3 rounded-md border bg-card p-4" data-dyor-report="true">
      <p className="text-sm font-medium">{report.tokenIdentity.symbol?.trim() ? report.tokenIdentity.symbol : "Symbol unavailable"} {report.tokenIdentity.name ? `· ${report.tokenIdentity.name}` : ""}</p>
      <p className="text-xs text-muted-foreground">Generated {report.generatedAt}</p>
      <ClaimList title="Token overview" claims={report.tokenIdentity.claims} availability={report.tokenIdentity.availability} reason={report.tokenIdentity.unavailableReason} />
      <ClaimList title="Markets" claims={report.marketSummary.claims} availability={report.marketSummary.availability} reason={report.marketSummary.unavailableReason} />
      <section>
        <h3 className="text-sm font-medium">Trade activity</h3>
        {report.marketActivity.availability === "available" ? (
          <p className="text-sm text-muted-foreground">{observedCounts(report.marketActivity)}</p>
        ) : (
          <p className="text-sm text-amber-200">{report.marketActivity.unavailableReason ?? "Trade activity is unavailable."}</p>
        )}
      </section>
      <ClaimList title="Liquidity" claims={report.liquidityActivity.claims} availability={report.liquidityActivity.availability} reason={report.liquidityActivity.unavailableReason} />
      <ClaimList title="Creator" claims={report.developerActivity.claims} availability={report.developerActivity.availability} reason={report.developerActivity.unavailableReason} />
      {missing.length ? (
        <section>
          <h3 className="text-sm font-medium">Missing data</h3>
          <ul className="mt-1 space-y-1 text-sm text-amber-200">
            {missing.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ClaimList({ title, claims, availability, reason }: { title: string; claims: { text: string }[]; availability: Availability; reason?: string }) {
  return (
    <section>
      <h3 className="text-sm font-medium">{title}</h3>
      {availability !== "available" ? <p className="text-sm text-amber-200">{reason ?? `${title} is ${availability}.`}</p> : null}
      <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
        {claims.map((claim) => <li key={claim.text}>{claim.text}</li>)}
      </ul>
    </section>
  );
}

const AVAILABILITY_LABELS: Record<string, string> = {
  holderConcentration: "Holder concentration",
  externalSentiment: "External sentiment",
  suspiciousActivity: "Suspicious activity",
  walletMetrics: "Wallet metrics",
  markets: "Markets",
};

function missingSections(report: DyorReport): string[] {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(report.dataAvailability)) {
    if (typeof value === "string" && value !== "available") lines.push(unavailableLine(key, value));
    if (value && typeof value === "object") {
      for (const [child, state] of Object.entries(value)) {
        if (state !== "available") lines.push(unavailableLine(`${key}.${child}`, state));
      }
    }
  }
  return lines;
}

function unavailableLine(key: string, state: string): string {
  const label = AVAILABILITY_LABELS[key] ?? key;
  const verb = key === "walletMetrics" ? "are" : "is";
  if ((state === "unavailable" || state === "not_available") && key === "walletMetrics") return "Wallet data unavailable.";
  if (state === "unavailable" || state === "not_available") return `${label} ${verb} unavailable.`;
  return `${label} ${verb} ${state}.`;
}

function observedCounts(activity: DyorReport["marketActivity"]): string {
  return [
    countText(activity.swapCount, "swap", "Swaps"),
    countText(activity.buyCount, "buy", "Buys"),
    countText(activity.sellCount, "sell", "Sells"),
  ].join(" · ");
}

function countText(value: number | null | undefined, singular: string, missingLabel: string): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return `${missingLabel} unavailable`;
  const noun = value === 1 ? singular : `${singular}s`;
  return `${value} ${noun}`;
}
