"use client";

import { useTransactionWallet } from "@/hooks/use-transaction-wallet";

import { useId, useState } from "react";
import { erc20Abi, formatUnits, parseUnits, type Address } from "viem";
import { useReadContract } from "wagmi";
import { PairFiFactoryAbi } from "@/lib/abis";
import { addresses } from "@/lib/chain/addresses";
import { activeChain } from "@/lib/chain/config";
import { useAssets, useConfig } from "@/hooks/use-api";
import { tradingPathLocked } from "@/lib/preview/hosted-trading-lock";
import { useTransaction } from "@/hooks/use-transaction";
import { TransactionStatus } from "@/components/transaction-status";
import { WalletButton } from "@/components/wallet-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatTokenAmount } from "@/lib/format";
import { walletError } from "@/lib/wallet/policy";
import { useSecondaryPairCreation } from "@/hooks/use-secondary-pair-creation";

export function AddPairPanel({
  tokenAddress,
  tokenSymbol,
  existingQuotes,
  primaryGraduated,
  onDone,
  initialQuote = "",
  proposalNote = null,
  canSign = true,
  signBlockedReason = null,
  indexedToken = null,
}: {
  tokenAddress: string;
  tokenSymbol: string;
  existingQuotes: string[];
  primaryGraduated: boolean;
  onDone?: () => void;
  initialQuote?: string;
  proposalNote?: string | null;
  canSign?: boolean;
  signBlockedReason?: string | null;
  indexedToken?: boolean | null;
}) {
  const { address, isConnected, chainId, switchChain } = useTransactionWallet();
  const fieldId = useId();
  const [networkError, setNetworkError] = useState<string | null>(null);
  const { data: config } = useConfig();
  const previewLocked = tradingPathLocked(config?.previewLockTrading);
  const { data: assets } = useAssets("ACTIVE");
  const tx = useTransaction();
  const [quoteChoice, setQuoteChoice] = useState<string | null>(null);
  const [seedOverride, setSeedOverride] = useState<string | null>(null);
  const wrongChain = Boolean(isConnected && chainId != null && chainId !== activeChain.id);
  const available = (assets?.assets ?? []).filter(
    (a) => a.status === "ACTIVE" && a.oracleStatus === "HEALTHY" && !existingQuotes.includes(a.address.toLowerCase()),
  );
  const matchedInitial = available.find((asset) => asset.address.toLowerCase() === initialQuote.toLowerCase())?.address;
  const quote = quoteChoice ?? matchedInitial ?? initialQuote;
  const selected = available.find((a) => a.address.toLowerCase() === quote.toLowerCase());
  // Secondary Pair Preflight: the full creation plan (creator authority, balances, allowances, contracts, current
  // preview and chosen seed) is computed from its own reads and ANDed with the existing four-read gate below.
  const creation = useSecondaryPairCreation({
    tokenAddress,
    quoteAddress: selected?.address ?? (quote ? quote : null),
    seedOverride,
    indexedToken,
  });
  const { plan } = creation;

  const { data: tokenDecimals, isError: decimalsError, isFetching: decimalsFetching } = useReadContract({
    chainId: activeChain.id,
    address: tokenAddress as Address,
    abi: erc20Abi,
    functionName: "decimals",
  });
  const decimals = tokenDecimals ?? 18;

  const { data: minSeed, isError: minimumError, isFetching: minimumFetching } = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "minSecondarySeedAmount",
    args: [tokenAddress as Address],
  });

  const { data: seedBps } = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "secondaryMinSeedBps",
  });

  const { data: minGraduationUsd } = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "secondaryMinGraduationUsd",
  });

  const seed = seedOverride ?? (minSeed !== undefined ? formatUnits(minSeed, decimals) : "");

  let seedRaw = 0n;
  try {
    seedRaw = parseUnits(seed || "0", decimals);
  } catch {
    seedRaw = 0n;
  }
  const seedMeetsMinimum = minSeed !== undefined && seedRaw >= minSeed;

  const { data: activationFee, isError: feeError, isFetching: feeFetching } = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "quoteSecondaryActivationFee",
    args: selected ? [selected.address as Address] : undefined,
    query: { enabled: Boolean(selected) },
  });

  const { data: preview, isError: previewError, isFetching: previewFetching } = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "previewCurveForSupply",
    args: selected ? [tokenAddress as Address, selected.address as Address, seedRaw] : undefined,
    query: { enabled: Boolean(selected) && seedMeetsMinimum },
  });
  const readsReady = tokenDecimals !== undefined && minSeed !== undefined && activationFee !== undefined && preview !== undefined
    && !decimalsError && !minimumError && !feeError && !previewError
    && !decimalsFetching && !minimumFetching && !feeFetching && !previewFetching;
  const preflightBlocked = !selected || !seedMeetsMinimum || !primaryGraduated || wrongChain || !readsReady || tx.busy || !plan.canCreate;
  const blocking = plan.report.checks.filter((check) => check.state !== "pass");

  const launch = async () => {
    if (previewLocked || !canSign || preflightBlocked || !selected || !address || typeof activationFee !== "bigint") return;
    if (typeof activationFee !== "bigint") return;
    if (!plan.canCreate) return;
    const fee = activationFee;
    // The plan must describe exactly this launch; otherwise the two read sources disagree and creation fails closed.
    const planned = plan.calls.find((call) => call.kind === "launch");
    if (!planned || planned.kind !== "launch") return;
    if (planned.baseToken.toLowerCase() !== tokenAddress.toLowerCase() || planned.quoteAsset.toLowerCase() !== selected.address.toLowerCase()) return;
    if (planned.seedAmount !== seedRaw.toString() || planned.activationFee !== fee.toString()) return;
    const baseApproval = plan.calls.find((call) => call.kind === "approve-base");
    const quoteApproval = plan.calls.find((call) => call.kind === "approve-quote");
    const calls: { label: string; address: Address; abi: typeof erc20Abi | typeof PairFiFactoryAbi; functionName: string; args: readonly unknown[] }[] = [];
    // Approvals are added only when the plan explicitly requires them.
    if (baseApproval && baseApproval.kind === "approve-base") {
      calls.push({
        label: `Approve ${tokenSymbol}`,
        address: tokenAddress as Address,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.factory, BigInt(baseApproval.amount)],
      });
    }
    if (quoteApproval && quoteApproval.kind === "approve-quote" && fee > 0n) {
      calls.push({
        label: `Approve ${selected.symbol} activation fee`,
        address: selected.address as Address,
        abi: erc20Abi,
        functionName: "approve",
        args: [addresses.factory, BigInt(quoteApproval.amount)],
      });
    }
    calls.push({
      label: `Add ${tokenSymbol}/${selected.symbol} market`,
      address: addresses.factory,
      abi: PairFiFactoryAbi,
      functionName: "launchSecondaryPair",
      args: [{ baseToken: tokenAddress as Address, quoteAsset: selected.address as Address, seedAmount: seedRaw }],
    });
    await tx.run(calls as never, () => onDone?.());
  };

  return (
    <section className="rounded-md border bg-card p-4">
      <h2 className="text-lg font-semibold">Add market</h2>
      {proposalNote ? <p className="mt-1 text-sm">{proposalNote}</p> : null}
      {previewLocked ? <p className="mt-2 text-xs text-amber-200">Secondary pair signing is locked in this preview.</p> : null}
      {!previewLocked && !canSign && signBlockedReason ? <p className="mt-2 text-xs text-amber-200">{signBlockedReason}</p> : null}
      <p className="mt-1 text-sm text-muted-foreground">
        Same token contract. New quote asset. Seed with {tokenSymbol} you already hold — DEXOMO does not mint additional supply.
        {config?.protocol?.secondaryPairActivationFeeUsd && config.protocol.secondaryPairActivationFeeUsd !== "0"
          ? " A protocol activation fee (100% treasury) is charged in the selected quote."
          : " Activation fee is currently 0."}
      </p>
      {!primaryGraduated && (
        <p className="mt-2 text-xs text-amber-200">The primary market must be graduated before a secondary pair can be activated.</p>
      )}
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${fieldId}-quote`} className="text-xs">Quote asset</Label>
          <select
            id={`${fieldId}-quote`}
            className="h-9 w-full rounded-md border bg-transparent px-2 text-sm"
            value={quote}
            onChange={(e) => setQuoteChoice(e.target.value)}
          >
            <option value="">Select WETH or USDG…</option>
            {available.map((a) => (
              <option key={a.address} value={a.address}>
                {a.symbol} · {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${fieldId}-seed`} className="text-xs">Seed amount ({tokenSymbol})</Label>
          <Input
            id={`${fieldId}-seed`}
            value={seed}
            onChange={(e) => setSeedOverride(e.target.value)}
            placeholder={minSeed !== undefined ? formatUnits(minSeed, decimals) : "Loading on-chain minimum…"}
          />
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        On-chain minimum: {minSeed !== undefined ? formatTokenAmount(minSeed, decimals, 0) : "…"} {tokenSymbol}
        {seedBps !== undefined ? ` (${Number(seedBps) / 100}% of live totalSupply` : ""}
        {minGraduationUsd !== undefined ? `, or enough for a $${Number(formatUnits(minGraduationUsd, 18)).toLocaleString()} graduation floor)` : seedBps !== undefined ? ")" : ""}
        . Seed below this reverts.
      </p>
      {selected && (
        <p className="mt-2 text-xs text-muted-foreground">
          Activation fee: {activationFee !== undefined ? formatTokenAmount(activationFee as bigint, selected.decimals, 6) : "…"} {selected.symbol}
          {preview
            ? ` · Preview graduation target: ${formatTokenAmount(preview[0], selected.decimals, 6)} ${selected.symbol}`
            : ""}
        </p>
      )}
      {selected && !readsReady && <p role="status" className="mt-2 text-xs text-amber-200">Waiting for current token decimals, minimum seed, activation fee, and curve preview. Creation stays disabled while a read is loading or unavailable.</p>}
      {selected && readsReady && blocking.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-amber-200">
          {blocking.map((check) => (
            <li key={check.id}>{check.detail}</li>
          ))}
        </ul>
      )}
      {networkError && wrongChain && <p role="alert" className="mt-2 text-xs text-amber-200">{networkError}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!isConnected ? (
          <WalletButton />
        ) : wrongChain ? (
          <Button variant="outline" type="button" data-chain-action="switch" onClick={() => {
            setNetworkError(null);
            void switchChain(activeChain.id).catch((error) => setNetworkError(walletError(error)));
          }}>Switch to {activeChain.name}</Button>
        ) : (
          <Button
            onClick={launch}
            disabled={previewLocked || typeof activationFee !== "bigint" || !canSign || preflightBlocked}
          >
            {previewLocked ? "Secondary pair locked in this preview" : "Create secondary pair"}
          </Button>
        )}
      </div>
      <TransactionStatus state={tx.state} onDismiss={tx.reset} />
    </section>
  );
}
