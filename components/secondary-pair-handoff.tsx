"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AddPairPanel } from "@/components/add-pair-panel";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";

export function SecondaryPairHandoff({
  tokenAddress,
  tokenSymbol,
  existingQuotes,
  primaryGraduated,
  onDone,
}: {
  tokenAddress: string;
  tokenSymbol: string;
  existingQuotes: string[];
  primaryGraduated: boolean;
  onDone?: () => void;
}) {
  const params = useSearchParams();
  const quote = params.get("quote") ?? "";
  const proposalId = params.get("proposal");
  const { address } = useTransactionWallet();
  const [checkedProposal, setCheckedProposal] = useState<string | null>(null);
  const [remoteLabel, setRemoteLabel] = useState<string | null>(null);
  const [remoteBlock, setRemoteBlock] = useState<string | null>(null);

  useEffect(() => {
    if (!proposalId) return;
    let cancel = false;
    const caller = address ? `?caller=${encodeURIComponent(address)}` : "";
    fetch(`/api/agents/pair-builder/${encodeURIComponent(proposalId)}${caller}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Proposal context is unavailable.");
        return body as { status: string; label: string | null; secondaryPairHref: string | null };
      })
      .then((body) => {
        if (cancel) return;
        setCheckedProposal(proposalId);
        setRemoteLabel(body.label);
        setRemoteBlock(
          body.secondaryPairHref
            ? null
            : `Proposal status is ${body.status}. Secondary pair signing stays closed until Pair Builder reports it ready.`,
        );
      })
      .catch((err: Error) => {
        if (cancel) return;
        setCheckedProposal(proposalId);
        setRemoteLabel(null);
        setRemoteBlock(err.message);
      });
    return () => {
      cancel = true;
    };
  }, [proposalId, address]);

  const proposalReady = Boolean(proposalId) && checkedProposal === proposalId;
  const proposalLabel = proposalReady ? remoteLabel : null;
  const proposalBlock = !proposalId ? null : proposalReady ? remoteBlock : "Checking proposal context…";

  return (
    <AddPairPanel
      tokenAddress={tokenAddress}
      tokenSymbol={tokenSymbol}
      existingQuotes={existingQuotes}
      primaryGraduated={primaryGraduated}
      initialQuote={quote}
      proposalNote={proposalLabel}
      canSign={!proposalBlock}
      signBlockedReason={proposalBlock}
      onDone={onDone}
    />
  );
}
