"use client";

import { useTransactionWallet } from "@/hooks/use-transaction-wallet";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useReadContract, useReadContracts, useSwitchChain } from "wagmi";
import { decodeEventLog, formatUnits, type Address, type Hash } from "viem";
import { usePublicClient } from "wagmi";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Rocket, Upload } from "lucide-react";
import type { Asset } from "@/lib/api/types";
import { PairFiFactoryAbi, FeeManagerAbi } from "@/lib/abis";
import { addresses, isProtocolConfigured, protocolNotReadyReason } from "@/lib/chain/addresses";
import { activeChain } from "@/lib/chain/config";
import { api, ApiError, useConfig } from "@/hooks/use-api";
import { walletError } from "@/lib/wallet/policy";
import { tradingPathLocked } from "@/lib/preview/hosted-trading-lock";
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
import { formatBps, formatTokenAmount, formatUsd } from "@/lib/format";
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

const STEPS = ["Token", "Pair", "Review"];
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
  const { switchChainAsync } = useSwitchChain();
  const [networkError, setNetworkError] = useState<string | null>(null);
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const { data: config } = useConfig();
  const [step, setStep] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [form, setForm] = useState<TokenForm>(emptyForm);
  const [quote, setQuote] = useState<Asset | null>(null);
  const [similar, setSimilar] = useState<{ address: string; name: string }[]>([]);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [launchResult, setLaunchResult] = useState<LaunchResult | null>(null);
  const [metadataURI, setMetadataURI] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const tx = useTransaction();

  const errors = useMemo(() => validate(form), [form]);
  const visibleErrors = showErrors ? errors : {};
  const launchesPaused = config?.protocol?.launchesPaused || config?.protocol?.assetRegistryPaused;
  const previewLocked = tradingPathLocked(config?.previewLockTrading);
  const protocolReady = (config?.protocolConfigured ?? isProtocolConfigured) && isProtocolConfigured;
  const readsReady = Boolean(config && protocolReady && config.chain.id === activeChain.id);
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
    chainId: activeChain.id, address: addresses.factory, abi: PairFiFactoryAbi, functionName: "launchConfig",
    query: { enabled: readsReady } });
  const { data: fees } = useReadContracts({
    contracts: [
      { chainId: activeChain.id, address: addresses.feeManager, abi: FeeManagerAbi, functionName: "launchFee" },
      { chainId: activeChain.id, address: addresses.feeManager, abi: FeeManagerAbi, functionName: "getTradingFee" },
    ],
    query: { enabled: readsReady },
  });
  const launchFee = fees?.[0]?.result as bigint | undefined;
  const tradingFee = fees?.[1]?.result as readonly [bigint, bigint, bigint] | undefined;

  const preview = useReadContract({
    chainId: activeChain.id,
    address: addresses.factory,
    abi: PairFiFactoryAbi,
    functionName: "previewCurve",
    args: quote ? [quote.address as Address] : undefined,
    query: { enabled: readsReady && Boolean(quote), refetchInterval: 15_000 },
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

  const saveTokenDetails = async (): Promise<string | null> => {
    if (!address) {
      setSaveState("failed");
      setSaveError("Sign in or connect a wallet before saving token details.");
      return null;
    }
    setSaveState("saving");
    setSaveError(null);
    try {
      const meta = await api<{ metadataURI: string }>("/api/launch/metadata", { method: "POST", body: JSON.stringify({ ...form, creator: address }) });
      setMetadataURI(meta.metadataURI);
      setSaveState("saved");
      return meta.metadataURI;
    } catch (err) {
      const unavailable = err instanceof ApiError && (err.status >= 500 || err.code === "NATIVE_API_UNAVAILABLE" || err.code === "NATIVE_API_NOT_CONFIGURED");
      const message = unavailable || !(err instanceof ApiError) ? "Metadata unavailable" : err.message;
      setSaveState("failed");
      setSaveError(message);
      return null;
    }
  };

  const launch = async () => {
    if (previewLocked) return;
    if (!quote || !address || !publicClient || launchFee == null || !launchConfig || !tradingFee || !preview.data) return;
    if (!protocolReady) {
      tx.reset();
      alert(readyError ?? "DEXOMO contracts are not configured for this network.");
      return;
    }
    if (!quoteValid) {
      tx.reset();
      alert("The selected quote asset is not an ACTIVE Asset Registry entry with a healthy oracle.");
      return;
    }
    const uri = metadataURI || (await saveTokenDetails());
    if (!uri) {
      tx.reset();
      return;
    }
    await tx.run(
      [
        {
          label: `Launch ${form.symbol} / ${quote.symbol}`,
          address: addresses.factory,
          abi: PairFiFactoryAbi,
          functionName: "launch",
          args: [{ name: form.name.trim(), symbol: form.symbol, quoteAsset: quote.address as Address, metadataURI: uri }],
          value: launchFee ?? 0n,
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

  const canNext = step === 0 ? Object.keys(errors).length === 0 : step === 1 ? quoteValid && !preview.isError && Boolean(preview.data) : true;

  if (existingToken) {
    return <ExistingTokenLaunch address={existingToken} />;
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="space-y-6">
        <ol className="flex flex-wrap items-center gap-2 text-xs">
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

        {networkError && wrongChain && <p role="alert" className="text-sm text-amber-300">{networkError}</p>}
        {readyError && (
          <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {readyError}
          </div>
        )}
        {wrongChain && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            <p className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> Wrong network. Wallet is on chain {walletChainId}. DEXOMO uses {activeChain.name} ({activeChain.id}).</p>
            <Button size="sm" variant="outline" onClick={() => { setNetworkError(null); void switchChainAsync({ chainId: activeChain.id }).catch((error) => setNetworkError(walletError(error))); }}>Switch to {activeChain.name}</Button>
          </div>
        )}
        {launchesPaused && (
          <div className="flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> New launches are currently paused by the protocol emergency controls. You can prepare a launch but the transaction will revert until launches resume.
          </div>
        )}
        {previewLocked && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Launch is unavailable in this Preview. You can review the steps without signing.
          </div>
        )}

        {step === 0 && (
          <section className="space-y-4 rounded-md border bg-card p-5">
            <div>
              <h2 className="text-lg font-semibold">Token information</h2>
              <p className="text-sm text-muted-foreground">Choose a name and symbol for your token.</p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FieldBlock label="Token name" error={visibleErrors.name}>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="AI Dog" maxLength={48} />
              </FieldBlock>
              <FieldBlock label="Token symbol" error={visibleErrors.symbol} hint="2–12 uppercase letters or digits">
                <Input value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} placeholder="AIDOG" maxLength={12} className="mono" />
              </FieldBlock>
            </div>
            {similar.length > 0 && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <div>
                  <p className="font-medium">{similar.length} token{similar.length > 1 ? "s" : ""} with the symbol {form.symbol} already exist on DEXOMO.</p>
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
            <FieldBlock label="Supply"><Input aria-label="Supply" readOnly value={launchConfig ? formatTokenAmount(launchConfig[0], 18, 0) : "Unavailable"} /><p className="mt-1 text-xs text-muted-foreground">Fixed by the current launch settings.</p></FieldBlock>
            <details className="space-y-4"><summary className="cursor-pointer text-sm text-muted-foreground">Optional description and links</summary>
            <FieldBlock label="Description" hint="optional" error={visibleErrors.description}>
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What is this token about?" rows={3} maxLength={600} />
            </FieldBlock>
            <div>
              <p className="mb-2 text-xs text-muted-foreground">Project links are optional. Leave blank if you do not have a site or socials.</p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {SOCIAL_FIELDS.map((field) => (
                  <FieldBlock key={field.key} label={field.label} hint="optional" error={visibleErrors[field.key]}>
                    <Input
                      value={form[field.key]}
                      onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}
                      placeholder={field.placeholder}
                    />
                  </FieldBlock>
                ))}
              </div>
            </div>
            </details>
          </section>
        )}

        {step === 1 && (
          <section className="space-y-4 rounded-md border bg-card p-5">
            <div>
              <h2 className="text-lg font-semibold">What should your token trade against?</h2>
              <p className="text-sm text-muted-foreground">
                The quote asset defines the market. {form.symbol || "Your token"} will be priced, bought and sold in the asset you pick.
              </p>
            </div>
            <AssetSelector value={quote} onChange={setQuote} />
            <dl className="grid grid-cols-1 gap-3 border-t pt-4 text-sm sm:grid-cols-2">
              <Row k="Selected pair" v={quote ? `${form.symbol} / ${quote.symbol}` : "Choose a quote asset"} />
              <Row k="Trading fee" v={tradingFee ? formatBps(tradingFee[0]) : "Unavailable"} />
              <Row k="Graduation target" v={launchConfig ? `${formatUsd(formatUnits(launchConfig[1], 18))} equivalent` : "Unavailable"} />
              <Row k="Creator fee" v={tradingFee ? formatBps(tradingFee[1]) : "Unavailable"} />
            </dl>
            <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Advanced</summary>
              <p className="mt-2">Standard launch uses a constant-product bonding curve. Supply and graduation settings are set by the protocol.</p>
              <p className="mt-2">Quote target: {preview.data && quote ? `${formatTokenAmount(preview.data[0], quote.decimals, 4)} ${quote.symbol}` : "Unavailable"}. Testnet quotes may use test price feeds.</p>
            </details>
            {preview.isError && (
              <p className="text-sm text-amber-300">The oracle for {quote?.symbol} is stale or unavailable, so the factory cannot size the curve. Launching will revert until the feed recovers.</p>
            )}
            {showErrors && !quoteValid && <p className="text-sm text-rose-300">Choose an active quote asset with a healthy price feed.</p>}
          </section>
        )}

        {step === 2 && quote && (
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
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm md:grid-cols-2">
              <Row k="Token name" v={form.name} />
              <Row k="Symbol" v={form.symbol} />
              <Row k="Supply" v={launchConfig ? formatTokenAmount(launchConfig[0], 18, 0) : "Unavailable"} />
              <Row k="Quote" v={`${quote.symbol} (${quote.address.slice(0, 10)}…)`} />
              <Row k="Pair" v={`${form.symbol} / ${quote.symbol}`} />
              <Row k="Launch" v="Bonding curve" />
              <Row k="Graduation" v={launchConfig ? `${formatUsd(formatUnits(launchConfig[1], 18))} equivalent` : "—"} />
              <Row k="Trading fee" v={tradingFee ? formatBps(tradingFee[0]) : "—"} />
              <Row k="Launch fee" v={launchFee == null ? "Unavailable" : launchFee === 0n ? "Free (gas only)" : `${formatUnits(launchFee, 18)} ETH`} />
              <Row k="Primary pair" v="FREE" />
              <Row k="Creator fee" v={tradingFee ? formatBps(tradingFee[1]) : "Unavailable"} />
              <Row k="Wallet" v={address ?? "Connect wallet to launch"} />
              <Row k="Estimated gas" v="Shown by your wallet before signing" />
            </dl>
            <p className="text-xs text-muted-foreground">Quote asset prices and market conditions may change. The graduation target in {quote.symbol} units is fixed at launch time from the oracle price.</p>
            {saveState === "saving" && <p className="text-sm text-muted-foreground">Saving token details…</p>}
            {saveState === "saved" && <p className="text-sm text-emerald-200">Token details saved. This does not send the launch transaction.</p>}
            {saveState === "failed" && saveError && (
              <div role="alert" className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                <div>
                  <p>{saveError}</p>
                  <button type="button" className="mt-2 text-primary hover:underline" onClick={() => void saveTokenDetails()}>Retry save</button>
                </div>
              </div>
            )}
            {!isConnected ? (
              <WalletButton />
            ) : saveState !== "saved" ? (
              <Button size="lg" className="w-full" onClick={() => void saveTokenDetails()} disabled={saveState === "saving"}>
                {saveState === "saving" ? "Saving token details…" : "Save token details"}
              </Button>
            ) : (
              <Button size="lg" className="w-full" onClick={launch} disabled={tx.busy || Boolean(launchesPaused) || previewLocked || Boolean(readyError) || !quoteValid || launchFee == null || !launchConfig || !tradingFee || !preview.data}>
                <Rocket className="size-4" /> {previewLocked ? "Launch locked in this preview" : readyError ? "Contracts not configured" : tx.busy ? "Confirm in wallet…" : "Launch Token"}
              </Button>
            )}
            <TransactionStatus state={tx.state} onDismiss={tx.reset} onRetry={tx.state.stage === "failed" ? () => void launch() : undefined} />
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
            <Button onClick={() => {
              if (step === 0 && Object.keys(errors).length > 0) {
                setShowErrors(true);
                return;
              }
              if (step === 1 && !canNext) {
                setShowErrors(true);
                return;
              }
              setShowErrors(false);
              setStep((s) => s + 1);
            }}>
              Continue <ArrowRight className="size-4" />
            </Button>
          )}
        </div>
      </div>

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
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm md:grid-cols-2">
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
        <Row k="Launch status" v={indexed ? "Confirmed on-chain · indexed" : "Confirmed on-chain · indexing into DEXOMO"} />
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
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm md:grid-cols-2">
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
    <div className="flex min-w-0 items-start justify-between gap-4 border-b border-white/5 py-1">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="min-w-0 break-words tabular text-right [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}
