"use client";

import { useTransactionWallet } from "@/hooks/use-transaction-wallet";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { erc20Abi, formatUnits, type Address } from "viem";
import { useReadContract, useSwitchChain } from "wagmi";
import { ArrowDownUp, Droplets, Info } from "lucide-react";
import type { Market } from "@/lib/api/types";
import { BondingCurveAbi, MockERC20Abi, MockUniswapV2RouterAbi, Permit2Abi, UniversalRouterAbi } from "@/lib/abis";
import { addresses, isProtocolConfigured } from "@/lib/chain/addresses";
import { ROBINHOOD_CHAIN_ID, activeChain, isTestnet } from "@/lib/chain/config";
import { PUBLIC_COPY } from "@/lib/home/public-copy";
import { formatTokenAmount, formatUsd, safeParseUnits } from "@/lib/format";
import { useTokenBalance, useAllowance, usePermit2Allowance } from "@/hooks/use-token";
import { useTransaction } from "@/hooks/use-transaction";
import { useConfig } from "@/hooks/use-api";
import { tradingPathLocked } from "@/lib/preview/hosted-trading-lock";
import { useV4ExactInputQuote } from "@/hooks/use-v4-quote";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TransactionStatus } from "@/components/transaction-status";
import { MarketStatusBadge, StatusBadge } from "@/components/status-badge";
import { TokenAvatar } from "@/components/token-avatar";
import { ExplorerLink } from "@/components/explorer-link";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  IDENTITY_LABELS,
  canExecuteTrade,
  formatV4FeeTier,
  tradeExecutionSpender,
  tradingVenue,
} from "@/lib/product/graduation";
import {
  PAIRFI_LAUNCHED_TOKEN_DECIMALS,
  PERMIT2_ALLOWANCE_TTL_SECONDS,
  V4_DEADLINE_SECONDS,
  V4_ROUTE_MISMATCH,
  V4_ROUTING_METADATA_UNAVAILABLE,
  amountOutMinimum,
  buildExactInputSwap,
  permit2AllowanceCovers,
  permit2ApproveArgs,
  routingInputFromMarket,
  slippagePercentToBps,
  unpackPermit2Allowance,
  validateV4Execution,
} from "@/lib/trading/v4";
import { pairSurfaceMayWrite, type TradeWriteSurface } from "@/lib/product/pair-execution";
import { cn } from "@/lib/utils";

type Mode = "buy" | "sell";
const SLIPPAGE_PRESETS = [0.5, 1, 3];
const DEADLINE_SECONDS = 600;
const AMM_FEE_BPS = 30;

function unixNowSeconds(): bigint {
  return BigInt(Math.floor(Date.now() / 1000));
}

export function TradingPanel({
  market: m,
  className,
  writeSurface = "protocol",
}: {
  market: Market;
  className?: string;
  writeSurface?: TradeWriteSurface;
}) {
  const writesLocked = !pairSurfaceMayWrite(writeSurface);
  const { address, isConnected, chainId: walletChainId } = useTransactionWallet();
  const { switchChainAsync } = useSwitchChain();
  const queryClient = useQueryClient();
  const { data: config } = useConfig();
  const [mode, setModeState] = useState<Mode>("buy");
  const [input, setInput] = useState("");
  const setMode = (m: Mode) => {
    setModeState(m);
    setInput("");
  };
  const [slippage, setSlippage] = useState(1);
  const [customSlippage, setCustomSlippage] = useState("");
  const tx = useTransaction();

  const base = m.base.address as Address;
  const quote = m.quote.address as Address;
  const curve = m.bondingCurve as Address;
  const router = addresses.uniswapRouter;
  const quoteDecimals = m.quote.decimals;
  const venue = tradingVenue(m);
  const onCurve = venue === "curve";
  const onAmm = venue === "v2";
  const onV4 = venue === "v4";
  const graduating = m.status === "GRADUATING";
  const halted = m.status === "PAUSED" || m.status === "DEPRECATED";
  const tradingPaused = config?.protocol?.tradingPaused ?? false;
  const previewLocked = tradingPathLocked(config?.previewLockTrading);
  const liveDiscovery = m.dataSource === "live";
  const quoteInactive = m.quote.status !== "ACTIVE";

  const v4Enabled = config?.v4TradingEnabled === true;
  const v4Gate = useMemo(
    () =>
      validateV4Execution({
        enabled: v4Enabled,
        chainId: activeChain.id,
        input: routingInputFromMarket({
          base: m.base,
          quote: m.quote,
          v4: m.v4,
          baseDecimals: PAIRFI_LAUNCHED_TOKEN_DECIMALS,
        }),
      }),
    [v4Enabled, m.base, m.quote, m.v4],
  );
  const showV4Trading = onV4 && m.status === "GRADUATED" && v4Gate.ok;
  const v4Infra = v4Gate.ok ? v4Gate.infra : null;
  const permit2 = v4Infra?.permit2 ?? null;
  const v4Router = v4Infra?.universalRouter ?? null;

  const inToken = mode === "buy" ? quote : base;
  const outToken = mode === "buy" ? base : quote;
  const inDecimals = mode === "buy" ? quoteDecimals : PAIRFI_LAUNCHED_TOKEN_DECIMALS;
  const outDecimals = mode === "buy" ? PAIRFI_LAUNCHED_TOKEN_DECIMALS : quoteDecimals;
  const inSymbol = mode === "buy" ? m.quote.symbol : m.base.symbol;
  const outSymbol = mode === "buy" ? m.base.symbol : m.quote.symbol;
  const spender = tradeExecutionSpender(venue, curve, router, permit2) as Address | null;

  const amountIn = useMemo(() => safeParseUnits(input, inDecimals), [input, inDecimals]);

  const { data: balanceIn, refetch: refetchBalIn } = useTokenBalance(inToken);
  const { data: balanceOut, refetch: refetchBalOut } = useTokenBalance(outToken);
  const { data: allowance, refetch: refetchAllowance } = useAllowance(inToken, spender ?? undefined);
  const { data: permit2Packed, refetch: refetchPermit2 } = usePermit2Allowance(
    permit2 ?? undefined,
    inToken,
    v4Router ?? undefined,
  );

  // ---- curve quotes
  const curveBuy = useReadContract({
    chainId: activeChain.id,
    address: curve,
    abi: BondingCurveAbi,
    functionName: "quoteBuy",
    args: amountIn ? [amountIn] : undefined,
    query: { enabled: onCurve && mode === "buy" && !!amountIn && amountIn > 0n, refetchInterval: 5_000 },
  });
  const curveSell = useReadContract({
    chainId: activeChain.id,
    address: curve,
    abi: BondingCurveAbi,
    functionName: "quoteSell",
    args: amountIn ? [amountIn] : undefined,
    query: { enabled: onCurve && mode === "sell" && !!amountIn && amountIn > 0n, refetchInterval: 5_000 },
  });
  const spot = useReadContract({
    chainId: activeChain.id,
    address: curve,
    abi: BondingCurveAbi,
    functionName: "currentPrice",
    query: { enabled: onCurve, refetchInterval: 5_000 },
  });

  // ---- AMM quotes
  const ammOut = useReadContract({
    chainId: activeChain.id,
    address: router,
    abi: MockUniswapV2RouterAbi,
    functionName: "getAmountsOut",
    args: amountIn ? [amountIn, [inToken, outToken]] : undefined,
    query: { enabled: onAmm && !showV4Trading && !!amountIn && amountIn > 0n, refetchInterval: 5_000 },
  });
  const v4Quote = useV4ExactInputQuote({
    enabled: showV4Trading && (walletChainId == null || walletChainId === ROBINHOOD_CHAIN_ID),
    gate: v4Gate,
    tokenIn: inToken,
    amountIn,
  });

  const quoteResult = useMemo(() => {
    if (!amountIn || amountIn === 0n) return null;
    if (onCurve && mode === "buy" && curveBuy.data) {
      const [tokensOut, quoteUsed, fee] = curveBuy.data;
      const spotPrice = spot.data ?? 0n; // quote raw per 1e18 base
      const execPrice = tokensOut > 0n ? ((quoteUsed - fee) * 10n ** 18n) / tokensOut : 0n;
      const impact = spotPrice > 0n ? Number(((execPrice - spotPrice) * 10_000n) / spotPrice) / 100 : 0;
      return { amountOut: tokensOut, amountInUsed: quoteUsed, fee, feeToken: m.quote.symbol, feeDecimals: quoteDecimals, impact, capped: quoteUsed < amountIn };
    }
    if (onCurve && mode === "sell" && curveSell.data) {
      const [quoteOut, fee] = curveSell.data;
      const spotPrice = spot.data ?? 0n;
      const execPrice = amountIn > 0n ? ((quoteOut + fee) * 10n ** 18n) / amountIn : 0n;
      const impact = spotPrice > 0n ? Number(((spotPrice - execPrice) * 10_000n) / spotPrice) / 100 : 0;
      return { amountOut: quoteOut, amountInUsed: amountIn, fee, feeToken: m.quote.symbol, feeDecimals: quoteDecimals, impact, capped: false };
    }
    if (onAmm && ammOut.data) {
      const out = ammOut.data[1];
      const fee = (amountIn * BigInt(AMM_FEE_BPS)) / 10_000n;
      // impact vs indexed spot price (quote per base)
      const spotQuotePerBase = Number(m.priceQuote);
      const inNum = Number(formatUnits(amountIn, inDecimals));
      const outNum = Number(formatUnits(out, outDecimals));
      const exec = mode === "buy" ? inNum / outNum : outNum / inNum;
      const impact = spotQuotePerBase > 0 && outNum > 0 ? Math.abs((mode === "buy" ? exec / spotQuotePerBase - 1 : 1 - exec / spotQuotePerBase) * 100) : 0;
      return { amountOut: out, amountInUsed: amountIn, fee, feeToken: inSymbol, feeDecimals: inDecimals, impact, capped: false };
    }
    if (showV4Trading && v4Quote.data) {
      return {
        amountOut: v4Quote.data.amountOut,
        amountInUsed: amountIn,
        fee: 0n,
        feeToken: inSymbol,
        feeDecimals: inDecimals,
        impact: null as number | null,
        capped: false,
      };
    }
    return null;
  }, [amountIn, onCurve, onAmm, showV4Trading, mode, curveBuy.data, curveSell.data, spot.data, ammOut.data, v4Quote.data, m.priceQuote, m.quote.symbol, quoteDecimals, inDecimals, outDecimals, inSymbol]);

  const minOut = quoteResult
    ? showV4Trading
      ? (() => {
          try {
            return amountOutMinimum(quoteResult.amountOut, slippagePercentToBps(slippage));
          } catch {
            return 0n;
          }
        })()
      : (quoteResult.amountOut * BigInt(Math.round((100 - slippage) * 100))) / 10_000n
    : 0n;
  const insufficient = amountIn !== null && balanceIn !== undefined && (quoteResult?.amountInUsed ?? amountIn) > balanceIn;
  const quoteFailed =
    (onCurve && mode === "buy" && curveBuy.isError) ||
    (onCurve && mode === "sell" && curveSell.isError) ||
    (onAmm && ammOut.isError) ||
    (showV4Trading && v4Quote.isError);
  const wrongNetwork = Boolean(isConnected && walletChainId != null && walletChainId !== activeChain.id);
  const spendAmount = quoteResult?.amountInUsed ?? amountIn ?? 0n;
  const needsApproval = amountIn !== null && allowance !== undefined && allowance < spendAmount;
  const needsPermit2 =
    showV4Trading &&
    amountIn !== null &&
    !permit2AllowanceCovers(unpackPermit2Allowance(permit2Packed), spendAmount, unixNowSeconds());

  const quoteUsd = Number(m.quote.priceUsd ?? 0);
  const usdValue = (raw: bigint, dec: number, isQuote: boolean) => {
    const n = Number(formatUnits(raw, dec));
    return isQuote ? n * quoteUsd : n * Number(m.priceUsd);
  };

  const disabledReason = writesLocked
    ? "Trading stays off on this page."
    : previewLocked
    ? "Trading is locked in this preview"
    : liveDiscovery
      ? "Live Robinhood pools are discovery-only here"
    : !isProtocolConfigured
      ? "DEXOMO contracts are not configured for this network"
    : !isConnected
    ? PUBLIC_COPY.walletRequired
    : walletChainId != null && walletChainId !== activeChain.id
      ? PUBLIC_COPY.wrongNetwork
    : showV4Trading && walletChainId != null && walletChainId !== ROBINHOOD_CHAIN_ID
      ? "Switch to Robinhood Chain to trade"
    : tradingPaused
      ? "Trading is paused protocol-wide"
      : halted
        ? `Market is ${m.status.toLowerCase()}`
        : graduating
          ? "Graduation pending"
          : mode === "buy" && onCurve && quoteInactive
            ? `${m.quote.symbol} is ${m.quote.status.toLowerCase()} in the registry — buying disabled`
            : !amountIn || amountIn === 0n
              ? "Enter an amount"
              : insufficient
                ? `Insufficient ${inSymbol}`
                : quoteFailed
                  ? "Quote unavailable"
                  : !quoteResult
                    ? "Fetching quote…"
                    : quoteResult.amountOut === 0n || (showV4Trading && minOut === 0n)
                      ? "Amount too small"
                      : null;

  const refreshAll = async () => {
    await Promise.all([refetchBalIn(), refetchBalOut(), refetchAllowance(), refetchPermit2()]);
    queryClient.invalidateQueries({ queryKey: ["market", m.pairId] });
    queryClient.invalidateQueries({ queryKey: ["trades", m.pairId] });
    queryClient.invalidateQueries({ queryKey: ["pair-position", m.pairId] });
    queryClient.invalidateQueries({ queryKey: ["portfolio"] });
  };

  const submit = async () => {
    if (writesLocked) return;
    if (!canExecuteTrade(venue, previewLocked, m.status, { v4TradingEnabled: v4Enabled })) return;
    if (!spender) return;
    if (!amountIn || !quoteResult || !address) return;
    if (showV4Trading && walletChainId !== ROBINHOOD_CHAIN_ID) return;
    const nowSeconds = unixNowSeconds();
    const deadline = nowSeconds + BigInt(showV4Trading ? V4_DEADLINE_SECONDS : DEADLINE_SECONDS);
    const spend = quoteResult.amountInUsed;
    const approveStep = {
      label: `Approve ${inSymbol}`,
      address: inToken,
      abi: erc20Abi,
      functionName: "approve" as const,
      args: [spender, spend] as const,
      skip: async () => {
        const { data } = await refetchAllowance();
        return (data ?? 0n) >= spend;
      },
    };

    if (showV4Trading) {
      if (!v4Gate.ok || !permit2 || !v4Router || minOut === 0n) return;
      const built = buildExactInputSwap({
        route: v4Gate.route,
        tokenIn: inToken,
        tokenOut: outToken,
        amountIn: spend,
        quotedOut: quoteResult.amountOut,
        slippageBps: slippagePercentToBps(slippage),
        nowSeconds,
        deadlineSeconds: BigInt(V4_DEADLINE_SECONDS),
      });
      const permit2Step = {
        label: `Allow this ${inSymbol} swap`,
        address: permit2,
        abi: Permit2Abi,
        functionName: "approve" as const,
        args: (() => {
          const a = permit2ApproveArgs(inToken, v4Router, spend, nowSeconds, BigInt(PERMIT2_ALLOWANCE_TTL_SECONDS));
          return [a.token, a.spender, a.amount, a.expiration] as const;
        })(),
        skip: async () => {
          const { data } = await refetchPermit2();
          if (!data) return false;
          return permit2AllowanceCovers(unpackPermit2Allowance(data), spend, unixNowSeconds());
        },
      };
      const swapStep = {
        label: `${mode === "buy" ? "Buying" : "Selling"} ${m.base.symbol}`,
        address: v4Router,
        abi: UniversalRouterAbi,
        functionName: "execute" as const,
        args: [built.commands, built.inputs, built.deadline] as const,
      };
      const hash = await tx.run([approveStep, permit2Step, swapStep] as never, async () => {
        await Promise.all([refetchAllowance(), refetchPermit2()]);
      });
      if (hash) {
        setInput("");
        await refreshAll();
      }
      return;
    }

    const tradeStep = onAmm
      ? {
        label: `${mode === "buy" ? "Buying" : "Selling"} ${m.base.symbol} on V2`,
          address: router,
          abi: MockUniswapV2RouterAbi,
          functionName: "swapExactTokensForTokens" as const,
          args: [spend, minOut, [inToken, outToken], address, deadline] as const,
        }
      : mode === "buy"
        ? { label: `Buying ${m.base.symbol}`, address: curve, abi: BondingCurveAbi, functionName: "buy" as const, args: [spend, minOut, deadline] as const }
        : { label: `Selling ${m.base.symbol}`, address: curve, abi: BondingCurveAbi, functionName: "sell" as const, args: [spend, minOut, deadline] as const };

    const hash = await tx.run([approveStep, tradeStep] as never, async () => {
      await refetchAllowance();
    });
    if (hash) {
      setInput("");
      await refreshAll();
    }
  };

  const graduate = async () => {
    if (writesLocked) return;
    if (previewLocked || !isProtocolConfigured) return;
    const hash = await tx.run([{ label: "Finalize graduation", address: curve, abi: BondingCurveAbi, functionName: "graduate", args: [] }] as never);
    if (hash) await refreshAll();
  };

  const faucet = async () => {
    if (writesLocked) return;
    const hash = await tx.run([{ label: `Claim test ${m.quote.symbol}`, address: quote, abi: MockERC20Abi, functionName: "faucet", args: [] }] as never);
    if (hash) await refetchBalIn();
  };

  const isMockFaucetAsset =
    isTestnet &&
    config?.testAssets.some((t) => t.token.toLowerCase() === quote.toLowerCase() && t.officialToken !== true);

  const submitLabel = showV4Trading
    ? needsApproval
      ? `Approve ${inSymbol}`
      : needsPermit2
        ? `Allow this ${inSymbol} swap`
        : `${mode === "buy" ? "Buy" : "Sell"} ${m.base.symbol}`
    : `${needsApproval ? `Approve ${inSymbol}` : mode === "buy" ? `Buy ${m.base.symbol}` : `Sell ${m.base.symbol}`}`;

  const busyLabel =
    tx.state.stage === "pending"
      ? "Confirming"
      : tx.state.stage === "confirmed"
        ? "Confirmed"
        : tx.state.label ?? "Confirm in wallet…";

  const applyPct = (pct: number) => {
    if (balanceIn === undefined) return;
    if (pct >= 100) {
      setInput(formatUnits(balanceIn, inDecimals));
      return;
    }
    setInput(formatUnits((balanceIn * BigInt(pct)) / 100n, inDecimals));
  };

  if (onV4 && !showV4Trading) {
    const v4DisabledReason = !v4Enabled
      ? "This market graduated to Uniswap V4. Graduation liquidity is permanently locked. Public DEXOMO V4 trading is not enabled. DEXOMO does not send this market back to the bonding curve or the V2 router."
      : !v4Gate.ok && v4Gate.code === "WRONG_CHAIN"
        ? "This market graduated to Uniswap V4. Graduation liquidity is permanently locked. V4 trading is only available on Robinhood Chain."
        : !v4Gate.ok && v4Gate.code === "POOL_ID_MISMATCH"
          ? `This market graduated to Uniswap V4. Graduation liquidity is permanently locked. ${V4_ROUTE_MISMATCH}`
          : !v4Gate.ok && v4Gate.code === "METADATA_UNAVAILABLE"
            ? `This market graduated to Uniswap V4. Graduation liquidity is permanently locked. ${V4_ROUTING_METADATA_UNAVAILABLE}`
            : "This market graduated to Uniswap V4. Graduation liquidity is permanently locked. DEXOMO does not send this market back to the bonding curve or the V2 router.";
    return (
      <div className={cn("flex flex-col gap-3 rounded-md border bg-card p-4", className)}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold">V4 liquidity live</p>
          <MarketStatusBadge market={m} />
        </div>
        <p className="text-xs text-muted-foreground">
          {v4DisabledReason}
          {m.status === "PAUSED"
            ? " Protocol status is paused — discovery only. The V4 pool stays on-chain."
            : m.status === "DEPRECATED"
              ? " Protocol status is deprecated. Locked V4 liquidity is unchanged."
              : ""}
        </p>
        <dl className="space-y-1.5 rounded-md bg-white/[0.03] p-3 text-xs">
          {m.v4?.poolId && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">{IDENTITY_LABELS.v4PoolId}</dt>
              <dd>
                <ExplorerLink value={m.v4.poolId} kind="bytes32" />
              </dd>
            </div>
          )}
          {m.v4?.locker && (
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">{IDENTITY_LABELS.locker}</dt>
              <dd>
                <ExplorerLink value={m.v4.locker} />
              </dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Locked liquidity</dt>
            <dd className="text-emerald-300">LOCKED · Permanent</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground">Routing</dt>
            <dd>Not enabled. Fork validation is not a public trading path.</dd>
          </div>
        </dl>
        <div className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-200">
          Public V4 trading is not enabled.
        </div>
        {previewLocked && <p className="text-[11px] text-amber-300">Trading is locked in this preview.</p>}
        {m.flagged && <p className="text-[11px] text-amber-300">Protocol risk flag: {m.flagNote ?? "this market is under review."}</p>}
      </div>
    );
  }

  if (m.status === "GRADUATED" && !onAmm && !onV4) {
    return (
      <div className={cn("flex flex-col gap-3 rounded-md border bg-card p-4", className)}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold">Graduated</p>
          <MarketStatusBadge market={m} />
        </div>
        <p className="text-xs text-muted-foreground">
          This market has left the bonding curve. DEXOMO is not offering a trade route for it here.
        </p>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-3 rounded-md border bg-card p-4", className)}>
      <div className="flex items-center justify-between">
        <div className="grid grid-cols-2 rounded-md border p-0.5 text-sm">
          {(["buy", "sell"] as Mode[]).map((mm) => (
            <button
              key={mm}
              type="button"
              aria-pressed={mode === mm}
              onClick={() => setMode(mm)}
              className={cn(
                "rounded px-4 py-1.5 font-medium capitalize",
                mode === mm ? (mm === "buy" ? "bg-emerald-500/20 text-emerald-200" : "bg-rose-500/20 text-rose-200") : "text-muted-foreground hover:text-foreground",
              )}
            >
              {mm === "buy" ? "Buy" : "Sell"}
            </button>
          ))}
        </div>
        <StatusBadge status={onAmm || showV4Trading ? "AMM" : "CURVE"} label={onAmm ? "Uniswap V2" : showV4Trading ? "Uniswap V4" : "Bonding curve"} />
      </div>

      <Field
        label="You pay"
        symbol={inSymbol}
        balance={balanceIn}
        decimals={inDecimals}
        onPct={applyPct}
      >
        <Input aria-label="Amount" inputMode="decimal" placeholder="0.00" value={input} onChange={(e) => setInput(e.target.value)} className="h-10 border-0 bg-transparent px-0 text-xl shadow-none focus-visible:ring-2 focus-visible:ring-ring/50" />
        <p className="tabular text-xs text-muted-foreground">{amountIn ? formatUsd(usdValue(amountIn, inDecimals, mode === "buy"), false) : "—"}</p>
      </Field>

      <div className="-my-1 flex justify-center">
        <button type="button" onClick={() => setMode(mode === "buy" ? "sell" : "buy")} className="rounded-full border bg-background p-1.5 text-muted-foreground hover:text-foreground" aria-label="Switch">
          <ArrowDownUp className="size-3.5" />
        </button>
      </div>

      <Field label="You receive" symbol={outSymbol} balance={balanceOut} decimals={outDecimals}>
        <p className="tabular h-10 text-xl leading-10">{quoteResult ? formatTokenAmount(quoteResult.amountOut, outDecimals, 8) : "—"}</p>
        <p className="tabular text-xs text-muted-foreground">{quoteResult ? formatUsd(usdValue(quoteResult.amountOut, outDecimals, mode === "sell"), false) : "—"}</p>
      </Field>

      {quoteResult && (
        <dl className="space-y-1 rounded-md bg-white/[0.03] p-3 text-xs">
          <Row label="Price impact" hint="Difference between the execution price and the current spot price.">
            {quoteResult.impact == null ? (
              <span className="tabular text-muted-foreground">—</span>
            ) : (
              <span className={cn("tabular", quoteResult.impact > 5 ? "text-rose-300" : quoteResult.impact > 1 ? "text-amber-300" : "")}>{quoteResult.impact.toFixed(2)}%</span>
            )}
          </Row>
          <Row
            label="Fee"
            hint={
              showV4Trading
                ? "Uniswap V4 pool fee paid to liquidity providers. DEXOMO does not add a post-graduation trading fee."
                : onAmm
                  ? "Legacy Uniswap V2 pool fee (0.30%) paid to liquidity providers."
                  : "Estimated fee deducted from this trade."
            }
          >
            <span className="tabular">
              {showV4Trading
                ? `${formatV4FeeTier(m.v4?.fee)} · stays in-pool`
                : `${formatTokenAmount(quoteResult.fee, quoteResult.feeDecimals, 6)} ${quoteResult.feeToken}`}
            </span>
          </Row>
          <Row label="Minimum received" hint="Your transaction reverts if you would receive less than this.">
            <span className="tabular">
              {formatTokenAmount(minOut, outDecimals, 8)} {outSymbol}
            </span>
          </Row>
          {quoteResult.capped && (
            <p className="pt-1 text-amber-300">
              Only {formatTokenAmount(quoteResult.amountInUsed, inDecimals, 6)} {inSymbol} is needed to buy out the remaining curve supply; you will be charged that amount.
            </p>
          )}
        </dl>
      )}

      <dl className="space-y-1 text-xs text-muted-foreground">
        <div className="flex items-center justify-between gap-3">
          <dt>Approval</dt>
          <dd>{!isConnected || !amountIn ? "—" : needsApproval || needsPermit2 ? "Approval required" : "Approved"}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt>Deadline</dt>
          <dd>{Math.round((showV4Trading ? Number(V4_DEADLINE_SECONDS) : DEADLINE_SECONDS) / 60)} min from confirmation</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt>Simulation</dt>
          <dd>{tx.state.stage === "preparing" ? "Checking" : tx.state.stage === "failed" && tx.state.error?.startsWith("Transaction simulation failed") ? "Failed" : quoteResult ? "Ready" : "—"}</dd>
        </div>
      </dl>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Slippage tolerance</span>
        <div className="flex items-center gap-1">
          {SLIPPAGE_PRESETS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setSlippage(s);
                setCustomSlippage("");
              }}
              className={cn("rounded border px-1.5 py-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", slippage === s && !customSlippage ? "border-primary text-foreground" : "hover:text-foreground")}
            >
              {s}%
            </button>
          ))}
          <input
            value={customSlippage}
            onChange={(e) => {
              setCustomSlippage(e.target.value);
              const n = Number(e.target.value);
              if (Number.isFinite(n) && n > 0 && n < 50) setSlippage(n);
            }}
            aria-label="Custom slippage"
            placeholder="Custom"
            className="w-14 rounded border bg-transparent px-1.5 py-0.5 text-right outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </div>
      </div>

      {wrongNetwork && (
        <Button className="w-full" variant="destructive" disabled={writesLocked} onClick={() => { if (writesLocked) return; void switchChainAsync({ chainId: activeChain.id }).catch(() => undefined); }}>
          Switch to {activeChain.name}
        </Button>
      )}

      {graduating ? (
        <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
          <p className="font-medium text-amber-200">Graduation target reached</p>
          <p className="text-xs text-amber-200/80">
            Curve trading is disabled. Anyone can finalize graduation: remaining supply and collected {m.quote.symbol} migrate to external liquidity with permanently locked principal.
          </p>
          <Button className="w-full" onClick={graduate} disabled={writesLocked || tx.busy || !isConnected || previewLocked || !isProtocolConfigured}>
            {previewLocked ? "Graduation locked in this preview" : "Finalize graduation"}
          </Button>
        </div>
      ) : (
        <Button
          className={cn("h-11 w-full text-base font-semibold", mode === "buy" ? "bg-emerald-500 text-black hover:bg-emerald-400" : "bg-rose-500 text-black hover:bg-rose-400")}
          disabled={writesLocked || Boolean(disabledReason) || tx.busy}
          onClick={submit}
        >
          {tx.busy || tx.state.stage === "confirmed" ? busyLabel : disabledReason ?? submitLabel}
        </Button>
      )}

      {isMockFaucetAsset && mode === "buy" && (
        <Button variant="outline" size="sm" onClick={faucet} disabled={writesLocked || tx.busy || !isConnected}>
          <Droplets className="size-3.5" /> Get 1,000 test {m.quote.symbol} (testnet faucet)
        </Button>
      )}

      <TransactionStatus state={tx.state} onDismiss={tx.reset} onRetry={tx.state.stage === "failed" ? () => void submit() : undefined} />

      {m.quote.status !== "ACTIVE" && (
        <p className="text-[11px] text-amber-300">
          {m.quote.symbol} is {m.quote.status.toLowerCase()} in the Asset Registry. New buys on the curve are blocked on-chain; selling remains available.
        </p>
      )}
      {m.flagged && <p className="text-[11px] text-amber-300">Protocol risk flag: {m.flagNote ?? "this market is under review."}</p>}
    </div>
  );
}

function Field({
  label,
  symbol,
  balance,
  decimals,
  onPct,
  children,
}: {
  label: string;
  symbol: string;
  balance?: bigint;
  decimals: number;
  onPct?: (pct: number) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-md border bg-background/40 p-3">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        <span className="tabular">Balance: {balance !== undefined ? formatTokenAmount(balance, decimals, 4) : "—"}</span>
      </div>
      <div className="mt-1 flex items-center gap-3">
        <div className="min-w-0 flex-1">{children}</div>
        <div className="flex shrink-0 items-center gap-2 rounded-md border bg-card px-2 py-1.5 text-sm font-medium">
          <TokenAvatar symbol={symbol} size={18} />
          {symbol}
        </div>
      </div>
      {onPct && balance !== undefined && balance > 0n && (
        <div className="mt-2 flex flex-wrap gap-1">
          {[25, 50, 75, 100].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onPct(p)}
              className="rounded border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-foreground"
            >
              {p === 100 ? "MAX" : `${p}%`}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="flex items-center gap-1 text-muted-foreground">
        {label}
        <Tooltip>
          <TooltipTrigger asChild>
            <Info className="size-3 cursor-help" />
          </TooltipTrigger>
          <TooltipContent className="max-w-60 text-xs">{hint}</TooltipContent>
        </Tooltip>
      </dt>
      <dd>{children}</dd>
    </div>
  );
}
