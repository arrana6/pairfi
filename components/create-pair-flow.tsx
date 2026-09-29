"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AddPairPanel } from "@/components/add-pair-panel";
import { useToken } from "@/hooks/use-api";
import { useTransactionWallet } from "@/hooks/use-transaction-wallet";
import { isAgentAddress, normalizeAgentAddress } from "@/lib/agents/live/types";

export function CreatePairFlow({
  proposalId,
  base,
  quote,
}: {
  proposalId: string | null;
  base: string | null;
  quote: string | null;
}) {
  const { address } = useTransactionWallet();
  const tokenAddress = base && isAgentAddress(base) ? normalizeAgentAddress(base) ?? undefined : undefined;
  const { data, isLoading, isError, refetch } = useToken(tokenAddress);
  const [proposalLabel, setProposalLabel] = useState<string | null>(null);
  const [proposalBlock, setProposalBlock] = useState<string | null>(proposalId ? "Checking proposal context…" : null);

  useEffect(() => {
    if (!proposalId) return;
    let cancel = false;
    const caller = address ? `?caller=${address}` : "";
    fetch(`/api/agents/pair-builder/${proposalId}${caller}`)
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Proposal context is unavailable.");
        return body as { status: string; label: string | null; createPairHref: string | null };
      })
      .then((body) => {
        if (cancel) return;
        setProposalLabel(body.label);
        setProposalBlock(body.createPairHref ? null : `Proposal status is ${body.status}. Create Pair stays closed until Pair Builder reports it ready.`);
      })
      .catch((err: Error) => {
        if (!cancel) setProposalBlock(err.message);
      });
    return () => {
      cancel = true;
    };
  }, [proposalId, address]);

  if (!tokenAddress) {
    return <p className="rounded-md border bg-card p-4 text-sm text-muted-foreground">Choose a base token from Pair Builder. This page does not start a pair without one.</p>;
  }
  if (isLoading) return <p className="text-sm text-muted-foreground">Reading the token from PairFi…</p>;
  if (isError || !data) return <p className="text-sm text-amber-200">Token data is unavailable. Pair creation stays closed until PairFi can read it again.</p>;

  const isCreator = Boolean(address && address.toLowerCase() === data.token.creator.toLowerCase());
  const primaryGraduated = data.markets.some((market) => market.isPrimary && market.status === "GRADUATED");
  const blocked = proposalBlock ?? (!isCreator ? "Only the token creator can sign from this page." : null);

  return (
    <div className="space-y-4">
      <div>
        <Link href="/agents/pair-builder" className="text-sm text-muted-foreground hover:text-foreground">Pair Builder</Link>
        <h1 className="mt-2 text-2xl font-semibold">Create Pair</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          {proposalLabel ?? "Create Pair uses the current chain read for seed, fee, graduation, quote status, and balances."} The creator wallet signs. PairFi does not submit this transaction for you.
        </p>
      </div>
      {data.pairFiNative === false ? <p className="text-sm text-amber-200">This token is not PairFi-native.</p> : null}
      {blocked ? <p className="text-sm text-amber-200">{blocked}</p> : null}
      {data.pairFiNative !== false ? (
        <AddPairPanel
          tokenAddress={data.token.address}
          tokenSymbol={data.token.symbol}
          existingQuotes={data.markets.map((market) => market.quote.address.toLowerCase())}
          primaryGraduated={primaryGraduated}
          initialQuote={quote ?? ""}
          proposalNote={proposalLabel}
          canSign={!blocked && isCreator}
          signBlockedReason={blocked}
          onDone={() => void refetch()}
        />
      ) : null}
    </div>
  );
}
