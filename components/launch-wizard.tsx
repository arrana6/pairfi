"use client";

import { useTransactionWallet } from "@/hooks/use-transaction-wallet";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useReadContract, useReadContracts } from "wagmi";
import { decodeEventLog, formatUnits, type Address, type Hash } from "viem";
import { usePublicClient } from "wagmi";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Rocket, Upload } from "lucide-react";
import type { Asset } from "@/lib/api/types";
import { PairFiFactoryAbi, FeeManagerAbi } from "@/lib/abis";
import { addresses, isProtocolConfigured, protocolNotReadyReason } from "@/lib/chain/addresses";
import { activeChain } from "@/lib/chain/config";
import { api, useConfig } from "@/hooks/use-api";
import { useTransaction } from "@/hooks/use-transaction";
import { AssetSelector } from "@/components/asset-selector";
import { TokenAvatar, PairAvatar } from "@/components/token-avatar";
import { TransactionStatus } from "@/components/transaction-status";
import { WalletButton } from "@/components/wallet-button";
import { ExplorerLink } from "@/components/explorer-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatBps, formatQuotePrice, formatTokenAmount, formatUsd } from "@/lib/format";
import { optionalLinkError, TOKEN_LINK_KINDS, type TokenLinkKind } from "@/lib/token-links";
import { INDEXING_WAIT_MESSAGE } from "@/lib/indexer/token-lookup";
import { cn } from "@/lib/utils";

type LaunchResult = {
  pairId: string;
  token: Address;
  curve: Address;
  quote: Address;
  quoteSymbol: string;
  creator: Address;
  txHash: Hash;
  name: string;
  symbol: string;
  network: string;
  chainId: number;
};

const STEPS = ["Token", "Quote asset", "Configuration", "Preview"];
const MAX_LOGO_BYTES = 200 * 1024;

type TokenForm = {
  name: string;
  symbol: string;
  logoUrl: string;
  description: string;
  website: string;
  x: string;
  telegram: string;
  discord: string;
  github: string;
};

const emptyForm: TokenForm = {
  name: "",
  symbol: "",
  logoUrl: "",
  description: "",
  website: "",
  x: "",
  telegram: "",
  discord: "",
  github: "",
};

const SOCIAL_FIELDS: { key: TokenLinkKind; label: string; placeholder: string }[] = [
  { key: "website", label: "Website", placeholder: "https://example.com" },
  { key: "x", label: "X / Twitter", placeholder: "https://x.com/handle" },
  { key: "telegram", label: "Telegram", placeholder: "https://t.me/handle" },
  { key: "discord", label: "Discord", placeholder: "https://discord.gg/invite" },
  { key: "github", label: "GitHub", placeholder: "https://github.com/org" },
];

export function LaunchWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const existingToken = searchParams.get("token");
  const { address, isConnected, chainId: walletChainId } = useTransactionWallet();
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const { data: config } = useConfig();
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<TokenForm>(emptyForm);
  const [quote, setQuote] = useState<Asset | null>(null);
  const [similar, setSimilar] = useState<{ address: string; name: string }[]>([]);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [launchResult, setLaunchResult] = useState<LaunchResult | null>(null);
  const tx = useTransaction();

  const errors = useMemo(() => validate(form), [form]);
  const launchesPaused = config?.protocol?.launchesPaused || config?.protocol?.assetRegistryPaused;
  const previewLocked = config?.previewLockTrading ?? false;
  const protocolReady = (config?.protocolConfigured ?? isProtocolConfigured) && isProtocolConfigured;
  const readyError =
    config?.deploymentError ??
    (protocolReady ? null : protocolNotReadyReason(activeChain.id));
  const wrongChain = Boolean(isConnected && walletChainId != null && walletChainId !== activeChain.id);
  const quoteValid = Boolean(quote && quote.status === "ACTIVE" && quote.oracleStatus === "HEALTHY");

  useEffect(() => {
    const symbol = form.symbol;
    const t = setTimeout(() => {
      if (!/^[A-Z0-9]{2,12}$/.test(symbol)) {
        setSimilar([]);
        return;
      }
      api<{ similar: { address: string; name: string }[] }>(`/api/launch/metadata?symbol=${symbol}`).then((r) => setSimilar(r.similar)).catch(() => setSimilar([]));
    }, 300);
    return () => clearTimeout(t);
  }, [form.symbol]);

  const { data: launchConfig } = useReadContract({
    chainId: activeChain.id, address: addresses.factory, abi: PairFiFactoryAbi, functionName: "launchConfig" });
  const { data: fees } = useReadContracts({
    contracts: [
      { chainId: activeChain.id, address: addresses.feeManager, abi: FeeManagerAbi, functionName: "launchFee" },
      { chainId: activeChain.id, address: addresses.feeManager, abi: FeeManagerAbi, functionName: "getTradingFee" },
    ],
  });
  const launchFee = (fees?.[0]?.result as bigint | undefined) ?? 0n;
  const tradingFee = fees?.[1]?.result as readonly [bigint, bigint, bigint] | undefined;

  const preview = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "previewCurve",
    args: quote ? [quote.address as Address] : undefined,
    query: { enabled: Boolean(quote), refetchInterval: 15_000 },
  });

  const onLogo = async (file: File | undefined) => {
    setLogoError(null);
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|svg\+xml|gif)$/.test(file.type)) return setLogoError("Logo must be PNG, JPG, WEBP, GIF or SVG.");
    if (file.size > MAX_LOGO_BYTES) return setLogoError("Logo must be under 200 KB.");
    const reader = new FileReader();
    reader.onload = () => setForm((f) => ({ ...f, logoUrl: String(reader.result) }));
    reader.readAsDataURL(file);
  };

  const launch = async () => {
    if (!quote || !address || !publicClient) return;
    if (!protocolReady) {
      tx.reset();
      alert(readyError ?? "PairFi contracts are not configured for this network.");
      return;
    }
    if (!quoteValid) {
      tx.reset();
      alert("The selected quote asset is not an ACTIVE Asset Registry entry with a healthy oracle.");
      return;
    }
    let metadataURI = "";
    try {
      const meta = await api<{ metadataURI: string }>("/api/launch/metadata", { method: "POST", body: JSON.stringify({ ...form, creator: address }) });
      metadataURI = meta.metadataURI;
    } catch (err) {
      tx.reset();
      alert(`Could not save token metadata: ${(err as Error).message}`);
      return;
    }
    await tx.run(
      [
        {
          label: `Launch ${form.symbol} / ${quote.symbol}`,
          address: addresses.factory,
          abi: PairFiFactoryAbi,
          functionName: "launch",
          args: [{ name: form.name.trim(), symbol: form.symbol, quoteAsset: quote.address as Address, metadataURI }],
          value: launchFee,
        },
      ] as never,
      async (h: Hash) => {
        const receipt = await publicClient.getTransactionReceipt({ hash: h });
        const confirmedChain = await publicClient.getChainId();
        if (confirmedChain !== activeChain.id) {
          throw new Error(`Launch confirmed on chain ${confirmedChain}, not ${activeChain.id}.`);
        }
        for (const log of receipt.logs) {
          try {
            const decoded = decodeEventLog({ abi: PairFiFactoryAbi, data: log.data, topics: log.topics });
            if (decoded.eventName === "PairCreated") {
              const args = decoded.args as {
                pairId: `0x${string}`;
                baseToken: Address;
                quoteAsset: Address;
                bondingCurve: Address;
                creator: Address;
              };
              setLaunchResult({
                pairId: args.pairId.toLowerCase(),
                token: args.baseToken,
                curve: args.bondingCurve,
                quote: args.quoteAsset,
                quoteSymbol: quote.symbol,
                creator: args.creator,
                txHash: h,
                name: form.name.trim(),
                symbol: form.symbol,
                network: activeChain.name,
                chainId: activeChain.id,
              });
            }
          } catch {}
        }
      },
    );
  };

  const canNext = step === 0 ? Object.keys(errors).length === 0 : step === 1 ? Boolean(quote) : true;

  if (existingToken) {
    return <ExistingTokenLaunch address={existingToken} />;
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <ol className="flex items-center gap-2 text-xs">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-2">
              <span className={cn("grid size-6 place-items-center rounded-full border text-[11px] font-medium", i < step ? "border-emerald-400 bg-emerald-400/20 text-emerald-200" : i === step ? "border-primary bg-primary/20 text-foreground" : "text-muted-foreground")}>
                {i < step ? <Check className="size-3" /> : i + 1}
              </span>
              <span className={cn(i === step ? "text-foreground" : "text-muted-foreground")}>{s}</span>
              {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-border" />}
            </li>
          ))}
        </ol>

        {readyError && (
          <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {readyError}
          </div>
        )}
        {wrongChain && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Wallet is on chain {walletChainId}. PairFi will switch you to {activeChain.name} ({activeChain.id}) before sending a launch transaction.
          </div>
        )}
        {launchesPaused && (
          <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> New launches are currently paused by the protocol emergency controls. You can prepare a launch but the transaction will revert until launches resume.
          </div>
        )}
        {previewLocked && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Launch is locked for this public preview. Local demo launches still work when PAIRFI_PREVIEW_LOCK_TRADING is off.
          </div>
        )}

        {step === 0 && (
          <section className="space-y-4 rounded-md border bg-card p-5">
            <div>
              <h2 className="text-lg font-semibold">Token information</h2>
              <p className="text-sm text-muted-foreground">A fixed supply of {launchConfig ? formatTokenAmount(launchConfig[0], 18, 0) : "—"} tokens is minted at launch. There is no mint function afterwards.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <FieldBlock label="Token name" error={errors.name}>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="AI Dog" maxLength={48} />
              </FieldBlock>
              <FieldBlock label="Token symbol" error={errors.symbol} hint="2–12 uppercase letters or digits">
                <Input value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} placeholder="AIDOG" maxLength={12} className="mono" />
              </FieldBlock>
            </div>
            {similar.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <div>
                  <p className="font-medium">{similar.length} token{similar.length > 1 ? "s" : ""} with the symbol {form.symbol} already exist on PairFi.</p>
                  <p>Symbols are not unique on-chain. Similar symbols may already exist. Verify the contract address before trading.</p>
                </div>
              </div>
            )}
            <FieldBlock label="Logo" hint="PNG, JPG, WEBP, GIF or SVG · max 200 KB" error={logoError ?? undefined}>
              <div className="flex items-center gap-3">
                <TokenAvatar symbol={form.symbol || "?"} logoUrl={form.logoUrl || null} size={48} />
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm hover:bg-muted">
                  <Upload className="size-3.5" /> Upload logo
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => onLogo(e.target.files?.[0])} />
                </label>
                {form.logoUrl && (
                  <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, logoUrl: "" })}>
                    Remove
                  </Button>
                )}
              </div>
            </FieldBlock>
            <FieldBlock label="Description" hint="optional" error={errors.description}>
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What is this token about?" rows={3} maxLength={600} />
            </FieldBlock>
            <div>
              <p className="mb-2 text-xs text-muted-foreground">Project links are optional. Leave blank if you do not have a site or socials.</p>
              <div className="grid gap-4 md:grid-cols-2">
                {SOCIAL_FIELDS.map((field) => (
                  <FieldBlock key={field.key} label={field.label} hint="optional" error={errors[field.key]}>
                    <Input
                      value={form[field.key]}
                      onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                      placeholder={field.placeholder}
                    />
                  </FieldBlock>
                ))}
              </div>
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="space-y-4 rounded-md border bg-card p-5">
            <div>
              <h2 className="text-lg font-semibold">What should your token trade against?</h2>
              <p className="text-sm text-muted-foreground">
                The quote asset defines the market. {form.symbol || "Your token"} will be priced, bought and sold in the asset you pick.
                PairFi reads ACTIVE Asset Registry contracts — approved quotes persist and can be reused for future launches.
                Only entries with a healthy oracle can be selected.
              </p>
            </div>
            {activeChain.testnet && (
              <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {activeChain.name} quotes come only from the on-chain Asset Registry. Some official testnet tokens use an explicitly labelled TEST mock oracle because this network has no documented production Chainlink feeds. Unregistered tickers are not shown.
              </p>
            )}
            <AssetSelector value={quote} onChange={setQuote} />
          </section>
        )}

        {step === 2 && (
          <section className="space-y-4 rounded-md border bg-card p-5">
            <div>
              <h2 className="text-lg font-semibold">Launch configuration</h2>
              <p className="text-sm text-muted-foreground">Standard Launch. Curve parameters are protocol-owned so every market is comparable; advanced settings are not exposed to creators in this version.</p>
            </div>
            <div className="rounded-md border border-primary/40 bg-primary/5 p-4">
              <div className="flex items-center gap-2">
                <Rocket className="size-4 text-primary" />
                <h3 className="font-semibold">Standard Launch</h3>
              </div>
              <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
                <Row k="Initial supply" v={launchConfig ? `${formatTokenAmount(launchConfig[0], 18, 0)} ${form.symbol || "tokens"}` : "—"} />
                <Row k="Bonding curve" v="Constant product with virtual reserves" />
                <Row k="Graduation target" v={launchConfig ? `${formatUsd(formatUnits(launchConfig[1], 18))} equivalent in ${quote?.symbol ?? "quote"}` : "—"} />
                <Row k="Graduation target (quote units)" v={preview.data && quote ? `${formatTokenAmount(preview.data[0], quote.decimals, 4)} ${quote.symbol}` : preview.isError ? "Oracle unavailable" : "—"} />
                <Row k="Curve supply" v={preview.data ? `${formatTokenAmount(preview.data[3], 18, 0)} sold on curve` : "—"} />
                <Row k="Reserved for graduation" v={preview.data && launchConfig ? `${formatTokenAmount(launchConfig[0] - preview.data[3], 18, 0)} + collected ${quote?.symbol}` : "—"} />
                <Row k="Starting price" v={preview.data && quote ? `${formatQuotePrice(startingPrice(preview.data[1], preview.data[2]), quote.symbol)} (${formatUsd(startingPrice(preview.data[1], preview.data[2]) * Number(quote.priceUsd ?? 0), false)})` : "—"} />
                <Row k="Trading fee (curve)" v={tradingFee ? `${formatBps(tradingFee[0])} · ${formatBps(tradingFee[1])} creator / ${formatBps(tradingFee[2])} protocol` : "—"} />
                <Row k="Creator allocation" v="None pre-minted. Creators earn the creator share of trading fees." />
                <Row k="Protocol allocation" v="None pre-minted. Protocol earns the protocol share of trading fees." />
                <Row k="Launch fee" v={launchFee === 0n ? "FREE (gas only)" : `${formatUnits(launchFee, 18)} ETH`} />
                <Row k="Primary pair fee" v="FREE" />
                <Row k="Liquidity after graduation" v="Permanently locked at graduation (contract-enforced)" />
              </dl>
            </div>
            {preview.isError && (
              <p className="text-sm text-amber-300">The oracle for {quote?.symbol} is stale or unavailable, so the factory cannot size the curve. Launching will revert until the feed recovers.</p>
            )}
          </section>
        )}

        {step === 3 && quote && (
          <section className="space-y-4 rounded-md border bg-card p-5">
            <div className="flex items-center gap-4">
              <PairAvatar base={form.symbol} quote={quote.symbol} baseLogo={form.logoUrl || null} size={56} />
              <div>
                <h2 className="text-2xl font-semibold tracking-tight">
                  {form.symbol} <span className="text-muted-foreground">/</span> {quote.symbol}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {form.name} quoted in {quote.name}
                  {quote.type === "STOCK_TOKEN" ? " Stock Token" : ""}
                </p>
              </div>
            </div>
            <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
              <Row k="Token" v={form.symbol} />
              <Row k="Quote" v={`${quote.symbol} (${quote.address.slice(0, 10)}…)`} />
              <Row k="Pair" v={`${form.symbol} / ${quote.symbol}`} />
              <Row k="Launch" v="Bonding curve" />
              <Row k="Graduation" v={launchConfig ? `${formatUsd(formatUnits(launchConfig[1], 18))} equivalent` : "—"} />
              <Row k="Trading fee" v={tradingFee ? formatBps(tradingFee[0]) : "—"} />
              <Row k="Launch fee" v={launchFee === 0n ? "FREE (gas only)" : `${formatUnits(launchFee, 18)} ETH`} />
              <Row k="Primary pair" v="FREE" />
              <Row k="Creator" v={address ?? "—"} />
            </dl>
            <p className="text-xs text-muted-foreground">Quote asset prices and market conditions may change. The graduation target in {quote.symbol} units is fixed at launch time from the oracle price.</p>
            {!isConnected ? (
              <WalletButton />
            ) : (
              <Button size="lg" className="w-full" onClick={launch} disabled={tx.busy || Boolean(launchesPaused) || previewLocked || Boolean(readyError) || !quoteValid}>
                <Rocket className="size-4" /> {previewLocked ? "Launch locked in this preview" : readyError ? "Contracts not configured" : tx.busy ? "Confirm in wallet…" : "Launch Market"}
              </Button>
            )}
            <TransactionStatus state={tx.state} onDismiss={tx.reset} />
            {launchResult && (
              <LaunchReceipt
                result={launchResult}
                onOpen={() => {
                  if (launchResult.pairId) router.push(`/pairs/${launchResult.pairId}`);
                  else router.push(`/tokens/${launchResult.token}`);
                }}
              />
            )}
          </section>
        )}

        <div className="flex items-center justify-between">
          <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0 || tx.busy}>
            <ArrowLeft className="size-4" /> Back
          </Button>
          {step < STEPS.length - 1 && (
            <Button onClick={() => setStep((s) => s + 1)} disabled={!canNext}>
              Continue <ArrowRight className="size-4" />
            </Button>
          )}
        </div>
      </div>

      <aside className="space-y-3">
        <div className="rounded-md border bg-card p-4">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Preview</p>
          <div className="mt-2 flex items-center gap-3">
            <PairAvatar base={form.symbol || "?"} quote={quote?.symbol ?? "?"} baseLogo={form.logoUrl || null} size={40} />
            <div>
              <p className="text-lg font-semibold">
                {form.symbol || "TOKEN"} <span className="text-muted-foreground">/</span> {quote?.symbol ?? "QUOTE"}
              </p>
              <p className="text-xs text-muted-foreground">{quote ? `Quote: ${quote.name}` : "Pick a quote asset in step 2"}</p>
            </div>
          </div>
        </div>
        <div className="rounded-md border bg-card p-4 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">How launching works</p>
          <ol className="mt-2 list-decimal space-y-1 pl-4">
            <li>The factory mints the full supply and deploys a bonding curve denominated in your quote asset.</li>
            <li>Buyers pay the quote asset; the price rises along the curve as supply is sold.</li>
            <li>When the graduation target is collected, remaining supply and all collected quote migrate to external liquidity with permanently locked principal.</li>
          </ol>
        </div>
        {quote?.type === "STOCK_TOKEN" && (
          <div className="rounded-md border bg-card p-4 text-[11px] text-muted-foreground">
            {quote.symbol} is a Stock Token issued by a third party that provides economic exposure to the underlying security. PairFi does not issue it. Availability and trading of certain assets may be restricted by jurisdiction.
          </div>
        )}
      </aside>
    </div>
  );
}

function LaunchReceipt({ result, onOpen }: { result: LaunchResult; onOpen: () => void }) {
  const [indexed, setIndexed] = useState(false);
  const [waiting, setWaiting] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      for (let i = 0; i < 40; i++) {
        try {
          await api(`/api/tokens/${result.token}`);
          if (!cancelled) {
            setIndexed(true);
            setWaiting(false);
          }
          return;
        } catch {
          if (!cancelled) setWaiting(true);
        }
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      if (!cancelled) setWaiting(false);
    };
    void poll();
    return () => {
      cancelled = true;
    };
  }, [result.token]);

  return (
    <div className="space-y-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-4">
      <p className="text-sm font-semibold text-emerald-200">Launch confirmed on {result.network}</p>
      <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
        <Row k="Token name" v={result.name} />
        <Row k="Token symbol" v={result.symbol} />
        <Row k="Token contract" v={<ExplorerLink value={result.token} kind="token" full />} />
        <Row k="Pair / bonding curve" v={<ExplorerLink value={result.curve} kind="address" full />} />
        <Row k="Quote asset" v={result.quoteSymbol} />
        <Row k="Quote contract" v={<ExplorerLink value={result.quote} kind="token" full />} />
        <Row k="Pair ID" v={<span className="mono break-all text-xs">{result.pairId}</span>} />
        <Row k="Creator" v={<ExplorerLink value={result.creator} kind="address" full />} />
        <Row k="Transaction" v={<ExplorerLink value={result.txHash} kind="tx" full />} />
        <Row k="Network" v={`${result.network} (${result.chainId})`} />
        <Row k="Launch status" v={indexed ? "Confirmed on-chain · indexed" : "Confirmed on-chain · indexing into PairFi"} />
      </dl>
      {waiting && !indexed && <p className="text-sm text-amber-200">{INDEXING_WAIT_MESSAGE}</p>}
      <Button className="w-full" onClick={onOpen} disabled={!indexed}>
        {indexed ? "Open market page" : INDEXING_WAIT_MESSAGE}
      </Button>
    </div>
  );
}

type LaunchTokenPayload = {
  token: {
    address: string;
    name: string;
    symbol: string;
    creator: string;
    createdAt: string;
    logoUrl: string | null;
    description: string | null;
  };
  pairCount: number;
  quotes: { address: string; symbol: string; name: string; available: boolean; status: string; oracleStatus: string }[];
};

function ExistingTokenLaunch({ address }: { address: string }) {
  const [data, setData] = useState<LaunchTokenPayload | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      for (let i = 0; i < 40; i++) {
        try {
          const result = await api<LaunchTokenPayload>(`/api/launch/token/${address}`);
          if (!cancelled) {
            setData(result);
            setWaiting(false);
            setError(null);
          }
          return;
        } catch (err) {
          const message = err instanceof Error ? err.message : "";
          if (!cancelled) {
            setWaiting(true);
            setError(/not found/i.test(message) ? INDEXING_WAIT_MESSAGE : message);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      if (!cancelled) {
        setWaiting(false);
        setError(INDEXING_WAIT_MESSAGE);
      }
    };
    void poll();
    return () => {
      cancelled = true;
    };
  }, [address]);

  if (!data) {
    return (
      <section className="space-y-3 rounded-md border bg-card p-5">
        <h2 className="text-lg font-semibold">Launch Market</h2>
        <p className="text-sm text-muted-foreground">{error ?? INDEXING_WAIT_MESSAGE}</p>
        {waiting && <p className="text-xs text-amber-200">{INDEXING_WAIT_MESSAGE}</p>}
      </section>
    );
  }

  const t = data.token;
  return (
    <section className="space-y-4 rounded-md border bg-card p-5">
      <h2 className="text-lg font-semibold">Launch Market</h2>
      <p className="text-sm text-muted-foreground">
        This token already exists on-chain. Markets are optional until you choose a quote and send a factory transaction.
      </p>
      <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-2">
        <Row k="Token name" v={t.name} />
        <Row k="Token symbol" v={t.symbol} />
        <Row k="Token address" v={<ExplorerLink value={t.address} kind="token" full />} />
        <Row k="Creator" v={<ExplorerLink value={t.creator} />} />
        <Row k="Metadata" v={t.description || t.logoUrl ? "Saved" : "On-chain name/symbol only"} />
        <Row k="Existing markets" v={String(data.pairCount)} />
      </dl>
      <div>
        <p className="mb-2 text-xs uppercase tracking-wider text-muted-foreground">Available primary quote options</p>
        <ul className="space-y-1 text-sm">
          {data.quotes.map((q) => (
            <li key={q.address} className="flex items-center justify-between rounded border px-3 py-2">
              <span>
                {q.symbol} <span className="text-muted-foreground">{q.name}</span>
              </span>
              <span className="text-xs text-muted-foreground">{q.available ? "available" : "already used"}</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-xs text-muted-foreground">No market transaction will be sent from this screen.</p>
    </section>
  );
}

function startingPrice(virtualQuote0: bigint, virtualToken0: bigint) {
  if (virtualToken0 === 0n) return 0;
  return Number(virtualQuote0) / Number(virtualToken0);
}

function validate(f: TokenForm): Partial<Record<keyof TokenForm, string>> {
  const e: Partial<Record<keyof TokenForm, string>> = {};
  if (!f.name.trim()) e.name = "Name is required";
  else if (f.name.trim().length > 48) e.name = "Max 48 characters";
  else if (/[<>{}]/.test(f.name)) e.name = "Invalid characters";
  if (!/^[A-Z0-9]{2,12}$/.test(f.symbol)) e.symbol = "2–12 uppercase letters or digits";
  if (f.description.length > 600) e.description = "Max 600 characters";
  for (const k of TOKEN_LINK_KINDS) {
    const err = optionalLinkError(k, f[k]);
    if (err) e[k] = err;
  }
  return e;
}

function FieldBlock({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">
        {label} {hint && <span className="font-normal text-muted-foreground">· {hint}</span>}
      </Label>
      {children}
      {error && <p className="text-[11px] text-rose-300">{error}</p>}
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-white/5 py-1">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="tabular text-right">{v}</dd>
    </div>
  );
}
