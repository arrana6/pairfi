"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AddPairPanel } from "@/components/add-pair-panel";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";

type HandoffResponse = {
  kind: "READY" | "BLOCKED" | "LOCKED" | "MISMATCH" | "UNSUPPORTED" | "REVISION_REQUIRED";
  canSign: boolean;
  message: string;
  detailHref?: string;
  secondaryPairHref?: string | null;
  action?: { chainId: number; baseToken: string; quoteAsset: string };
  revision?: number;
};

export const LINK_MISMATCH_COPY = "This link does not match the reviewed proposal";

/**
 * Proposal-backed handoff. The server-resolved revision supplies identity; query parameters are
 * navigation context only. A non-null secondaryPairHref is never proof: the returned identity is
 * compared with the displayed token, quote, chain and revision before anything is shown as actionable.
 */
export function SecondaryPairHandoff({
  tokenAddress,
  tokenSymbol,
  existingQuotes,
  primaryGraduated,
  onDone,
  indexedToken = null,
}: {
  tokenAddress: string;
  tokenSymbol: string;
  existingQuotes: string[];
  primaryGraduated: boolean;
  onDone?: () => void;
  indexedToken?: boolean | null;
}) {
  const params = useSearchParams();
  const quote = params.get("quote") ?? "";
  const proposalId = params.get("proposal");
  const revisionParam = params.get("revision");
  const chainParam = params.get("chainId");
  const { address } = useTransactionWallet();
  const [result, setResult] = useState<{ key: string; body: HandoffResponse | null; error: string | null } | null>(null);
  const key = `${proposalId}|${revisionParam}|${chainParam}|${quote}|${tokenAddress}|${address ?? ""}`;
  const revision = revisionParam && /^\d+$/.test(revisionParam) ? Number(revisionParam) : null;
  const chainId = chainParam && /^\d+$/.test(chainParam) ? Number(chainParam) : null;

  useEffect(() => {
    if (!proposalId || revision == null || chainId == null) return;
    let cancel = false;
    fetch(`/api/agents/proposals/${encodeURIComponent(proposalId)}/handoff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({ revision, chainId, baseToken: tokenAddress, quoteAsset: quote, wallet: address ?? null }),
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Proposal context is unavailable.");
        return body as HandoffResponse;
      })
      .then((body) => { if (!cancel) setResult({ key, body, error: null }); })
      .catch((err: Error) => { if (!cancel) setResult({ key, body: null, error: err.message }); });
    return () => { cancel = true; };
  }, [key, proposalId, revision, chainId, tokenAddress, quote, address]);

  if (!proposalId) {
    return <AddPairPanel tokenAddress={tokenAddress} tokenSymbol={tokenSymbol} existingQuotes={existingQuotes} primaryGraduated={primaryGraduated} initialQuote={quote} indexedToken={indexedToken} onDone={onDone} />;
  }

  const detailHref = `/agents/proposals/${encodeURIComponent(proposalId)}${revision != null ? `?revision=${revision}` : ""}`;
  let block: string;
  let note: string | null = null;
  if (revision == null || chainId == null) {
    block = "Inspect the current revision of this proposal before opening its action.";
  } else if (!result || result.key !== key) {
    block = "Checking proposal context…";
  } else if (result.error || !result.body) {
    block = result.error ?? "Proposal context is unavailable.";
  } else {
    const body = result.body;
    const identityMatches = Boolean(body.action && body.secondaryPairHref && body.revision === revision && body.action.chainId === chainId && body.action.baseToken === tokenAddress.toLowerCase() && body.action.quoteAsset === quote.toLowerCase());
    if (body.kind === "MISMATCH" || (body.action && !identityMatches)) block = LINK_MISMATCH_COPY;
    else block = body.message;
    note = body.kind === "LOCKED" ? "Proposal approved status does not unlock trading. Trading is locked in this preview." : null;
    // The reviewed-proposal wallet sequence is not wired into this form: its quote and seed are editable
    // and its fee read can be unresolved, so proposal-backed signing stays closed (fail closed).
    if (body.kind === "READY" && identityMatches) block = "Checks pass for this reviewed revision, but reviewed-proposal signing is not available in this build. Nothing was signed or submitted.";
  }

  return (
    <div className="space-y-2">
      <p className="text-xs" role="status" aria-live="polite">
        {block} <Link className="underline" href={detailHref}>Open proposal</Link>
      </p>
      <AddPairPanel
        tokenAddress={tokenAddress}
        tokenSymbol={tokenSymbol}
        existingQuotes={existingQuotes}
        primaryGraduated={primaryGraduated}
        initialQuote={quote}
        proposalNote={note}
        canSign={false}
        signBlockedReason={block}
        indexedToken={indexedToken}
        onDone={onDone}
      />
    </div>
  );
}
