"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { dyorHref } from "@/lib/agents/live/dyor/context";
import type { PreflightCheck } from "@/lib/agents/live/builder/preflight";
import type { PreparedCreation } from "@/lib/agents/live/builder/strategy";

type ProposalView = {
  id: string;
  baseToken: string;
  baseSymbol: string;
  quoteAsset: string;
  quoteSymbol: string;
  status: string;
  approvalPolicy: string;
  approvedBy: string | null;
  label: string | null;
  report: { checks: PreflightCheck[]; eligible: boolean };
  prepared: PreparedCreation;
  secondaryPairHref: string | null;
  eligibilityReason?: string | null;
};

export function PairBuilderPanel({ suggestionId, proposalId }: { suggestionId?: string | null; proposalId?: string | null }) {
  const client = useSyncExternalStore(subscribeClient, clientSnapshot, serverSnapshot);
  if (!client) return <p className="text-sm text-muted-foreground">Loading Pair Builder…</p>;
  return <PairBuilderReady suggestionId={suggestionId} proposalId={proposalId} />;
}

function subscribeClient() {
  return () => {};
}
function clientSnapshot() {
  return true;
}
function serverSnapshot() {
  return false;
}

function PairBuilderReady({ suggestionId, proposalId }: { suggestionId?: string | null; proposalId?: string | null }) {
  const { address } = useTransactionWallet();
  const [proposal, setProposal] = useState<ProposalView | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<"review" | "check" | null>(null);
  const [baseToken, setBaseToken] = useState("");
  const [quoteAsset, setQuoteAsset] = useState("");

  useEffect(() => {
    if (!proposalId) return;
    const caller = address ? `?caller=${address}` : "";
    fetch(`/api/agents/pair-builder/${proposalId}${caller}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(visibleError(body.error, "Pair Builder is unavailable."));
        return body as ProposalView;
      })
      .then(setProposal)
      .catch((err: Error) => setMessage(err.message));
  }, [proposalId, address]);

  const reviewSuggestion = async () => {
    if (!suggestionId || pending) return;
    setPending("review");
    setMessage(null);
    try {
      const response = await fetch(`/api/agents/suggestions/${encodeURIComponent(suggestionId)}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ caller: address ?? null }),
      });
      const body = await response.json();
      if (!response.ok) {
        setMessage(visibleError(body.error, "Pair Builder is unavailable."));
        return;
      }
      setProposal(body as ProposalView);
    } catch {
      setMessage("Pair Builder is unavailable.");
    } finally {
      setPending(null);
    }
  };

  const checkManual = async () => {
    if (pending) return;
    setPending("check");
    setMessage(null);
    try {
      const response = await fetch("/api/agents/pair-builder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ baseToken, quoteAsset, caller: address ?? null, suggestionId }),
      });
      const body = await response.json();
      if (!response.ok) {
        setMessage(visibleError(body.error, "Pair Builder is unavailable."));
        return;
      }
      setProposal(body as ProposalView);
    } catch {
      setMessage("Pair Builder is unavailable.");
    } finally {
      setPending(null);
    }
  };

  return (
    <section className="space-y-4" aria-label="Pair Builder" data-agent-live="pair-builder">
      <p className="text-sm text-muted-foreground">
        Pair Builder checks eligibility and prepares the existing secondary-pair flow. It does not sign, hold tokens, or submit a transaction.
      </p>
      {suggestionId && !proposal ? (
        <button type="button" className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50" disabled={pending !== null} onClick={() => void reviewSuggestion()}>
          {pending === "review" ? "Checking…" : "Check this suggestion"}
        </button>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">
          Base token
          <input className="mt-1 h-9 w-full rounded-md border bg-transparent px-2" value={baseToken} onChange={(event) => setBaseToken(event.target.value)} placeholder="0x…" />
        </label>
        <label className="text-sm">
          Quote asset
          <input className="mt-1 h-9 w-full rounded-md border bg-transparent px-2" value={quoteAsset} onChange={(event) => setQuoteAsset(event.target.value)} placeholder="0x…" />
        </label>
      </div>
      <button type="button" className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50" disabled={pending !== null} onClick={() => void checkManual()}>
        {pending === "check" ? "Checking…" : "Run eligibility checks"}
      </button>
      {message ? <p className="text-sm text-amber-200">{message}</p> : null}
      {proposal ? <ProposalResult proposal={proposal} /> : null}
    </section>
  );
}

function ProposalResult({ proposal }: { proposal: ProposalView }) {
  return (
    <div className="space-y-3 rounded-md border bg-card p-4" data-proposal-status={proposal.status}>
      {proposal.label ? <p className="text-sm">{proposal.label}</p> : null}
      <p className="text-lg font-semibold">{proposal.baseSymbol.trim() ? proposal.baseSymbol : "Symbol unavailable"}/{proposal.quoteSymbol.trim() ? proposal.quoteSymbol : "Symbol unavailable"}</p>
      <p className="text-sm text-muted-foreground">Status {proposalStatusLabel(proposal.status)} · Policy {approvalPolicyLabel(proposal.approvalPolicy)}</p>
      {proposal.approvedBy ? <p className="text-xs text-muted-foreground">Approved by {proposal.approvedBy}</p> : null}
      <ul className="space-y-2 text-sm">
        {proposal.report.checks.map((check) => (
          <li key={check.id} data-check={check.id} data-check-state={check.state}>
            <span className="font-medium">{check.label}: </span>
            <span className="text-muted-foreground">{checkStateLabel(check.state)}. {check.detail}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Pair Builder does not sign or submit this market.</p>
      <div className="flex flex-wrap gap-2">
        <Link className="text-sm text-primary hover:underline" href={dyorHref({ baseToken: proposal.baseToken, quoteAsset: proposal.quoteAsset, proposalId: proposal.id })}>
          Run DYOR
        </Link>
        {proposal.secondaryPairHref ? (
          <Link className="text-sm text-primary hover:underline" href={proposal.secondaryPairHref}>Create Secondary Pair</Link>
        ) : (
          <span className="text-sm text-muted-foreground" data-secondary-pair="disabled">Create Secondary Pair stays disabled until eligibility, approval, and a fresh chain read all pass.</span>
        )}
      </div>
    </div>
  );
}

const PROPOSAL_STATUS_LABELS: Record<string, string> = {
  PROPOSED: "Proposed",
  ELIGIBILITY_CHECKED: "Eligibility checked",
  AWAITING_APPROVAL: "Awaiting approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  AWAITING_CREATOR: "Awaiting creator",
  READY_TO_CREATE: "Ready to create",
  CREATED: "Created",
  EXPIRED: "Expired",
};

const APPROVAL_POLICY_LABELS: Record<string, string> = {
  HUMAN_REVIEW: "Human review",
  AUTO_APPROVE: "Creator must sign",
};

const CHECK_STATE_LABELS: Record<string, string> = {
  pass: "Passed",
  fail: "Failed",
  unavailable: "Unavailable",
};

function proposalStatusLabel(status: string): string {
  return PROPOSAL_STATUS_LABELS[status] ?? humanToken(status);
}

function approvalPolicyLabel(policy: string): string {
  return APPROVAL_POLICY_LABELS[policy] ?? humanToken(policy);
}

function checkStateLabel(state: string): string {
  return CHECK_STATE_LABELS[state] ?? humanToken(state);
}

function humanToken(value: string): string {
  const words = value.replaceAll("_", " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function visibleError(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  return value.split("\n")[0]?.trim() || fallback;
}
