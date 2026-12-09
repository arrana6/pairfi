"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useSignMessage } from "wagmi";
import { createSiweMessage } from "viem/siwe";
import { WalletButton } from "@/components/wallet-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfig } from "@/hooks/use-api";
import { formatUsdMicro } from "@/lib/dexomo/units";
import { cn } from "@/lib/utils";

type Mode = "autopilot" | "agent";

type Authorization = {
  id: string;
  strategyId: string;
  strategyVersion: number;
  experience: string;
  status: string;
  allocatedUsdMicro: string;
  expiresAt: string;
  haltCode: string | null;
  policy: {
    maxSingleBuyBps: number;
    maxExposureBps: number;
    dailyLossHaltBps: number;
    drawdownHaltBps: number;
    slippageBps: number;
    minTradeIntervalSeconds: number;
    approvedPairIds: string[];
  };
};

type DeskPayload = {
  ok: boolean;
  code?: string;
  message?: string;
  error?: string;
  flags: {
    mode: "paper";
    paperOnly: true;
    liveTradingRequested: boolean;
    autopilotLiveRequested: boolean;
    liveExecutionAvailable: false;
  };
  strategies: { id: string; version: number; experience: string; name: string; summary: string }[];
  documents: { id: string; version: string; title: string; text: string }[];
  acknowledgements: { key: string; label: string }[];
  bundleVersion: string;
  gaps: string[];
  siweStatement: string;
  localDemoSessionAvailable: boolean;
  session: { wallet: string; sessionId: string } | null;
  desk: {
    consent: { bundleVersion: string } | null;
    authorizations: Authorization[];
    accounts: { authorizationId: string; cashUsdMicro: string; realizedPnlUsdMicro: string }[];
    intents: { id: string; status: string; side: string; pairId: string; rejectionCode: string | null; rejectionReason: string | null; simulatedFillRef: string | null; settlementKind: string; createdAt: string }[];
    activity: { id: string; kind: string; message: string; createdAt: string }[];
    proposals: { id: string; status: string; side: string; pairId: string; rationale: string; eligibilityVerdict: string; notionalUsdMicro: string | null }[];
  } | null;
};

const WEEK = String(7 * 24 * 60 * 60);

async function call(path: string, body?: unknown) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await res.json().catch(() => ({}))) as DeskPayload & { intent?: { rejectionReason?: string }; message?: string; error?: string };
  if (!res.ok) {
    const error = new Error(payload.message || payload.error || `Request failed (${res.status})`);
    (error as Error & { payload: typeof payload }).payload = payload;
    throw error;
  }
  return payload;
}

export function TradingDesk({ mode }: { mode: Mode }) {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { data: config } = useConfig();
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [acks, setAcks] = useState<Record<string, boolean>>({});
  const [pairId, setPairId] = useState("");
  const [allocated, setAllocated] = useState("1000");
  const [notional, setNotional] = useState("10");
  const [limits, setLimits] = useState({
    maxSingleBuyBps: "500",
    maxExposureBps: "2500",
    dailyLossHaltBps: "300",
    drawdownHaltBps: "1000",
    slippageBps: "100",
    minTradeIntervalSeconds: "300",
    authorizationTtlSeconds: WEEK,
  });
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["trading-desk"],
    queryFn: () => call("/api/trading/bootstrap"),
  });
  const data = query.data ?? null;
  const loadError = query.error instanceof Error ? query.error.message : null;

  async function reload() {
    await queryClient.invalidateQueries({ queryKey: ["trading-desk"] });
  }

  const experience = mode === "autopilot" ? "AUTOPILOT" : "AGENT";
  const strategies = data?.strategies.filter((item) => item.experience === experience) ?? [];
  const strategy = strategies[0];
  const consentCurrent = Boolean(data?.desk?.consent && data.desk.consent.bundleVersion === data.bundleVersion);
  const authorizations = data?.desk?.authorizations.filter((item) => item.experience === experience) ?? [];

  const title = mode === "autopilot" ? "Auto Pilot" : "Trading Agent";
  const lede =
    mode === "autopilot"
      ? "Authorize one predefined paper strategy with hard limits. A simulated cycle can be rejected without asking again, but it cannot move real funds."
      : "The agent prepares a paper proposal from the eligibility report. The paper ledger changes only after you approve that proposal.";

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      setNotice(success);
      await reload();
    } catch (error) {
      const payload = (error as Error & { payload?: { intent?: { rejectionReason?: string } } }).payload;
      setNotice(payload?.intent?.rejectionReason || (error instanceof Error ? error.message : "Request failed"));
      await reload().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    if (!address || !config || !data) return;
    await run(async () => {
      const nonce = await call("/api/trading/auth/nonce", {});
      const message = createSiweMessage({
        address,
        chainId: config.chain.id,
        domain: window.location.host,
        nonce: String((nonce as { nonce?: string }).nonce ?? ""),
        uri: window.location.origin,
        version: "1",
        statement: data.siweStatement,
      });
      const signature = await signMessageAsync({ message });
      await call("/api/trading/auth/verify", { message, signature });
    }, "Paper-trading session recorded. This signature did not send a transaction.");
  }

  const policy = useMemo(() => {
    const numbers = Object.fromEntries(Object.entries(limits).map(([key, value]) => [key, Number(value)])) as Record<string, number>;
    return numbers;
  }, [limits]);

  return (
    <div className="space-y-6 pb-24">
      <section className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-amber-200">Paper / demo</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 max-w-3xl text-sm text-amber-50/90">{lede}</p>
        <p className="mt-2 text-sm text-amber-100/80">
          Live execution is {data?.flags.liveExecutionAvailable ? "unexpectedly available" : "off"}. Nothing on this page broadcasts a transaction or uses a server-side key.
          Manual trading stays on the pair page, where you sign every transaction.{" "}
          <Link href="/markets" className="underline">
            Open manual markets
          </Link>
          .
        </p>
      </section>

      {query.isLoading && <p className="text-sm text-muted-foreground">Loading paper desk…</p>}
      {loadError && <p className="rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-100">{loadError}</p>}
      {notice && <p className="rounded-md border bg-white/[0.03] p-3 text-sm">{notice}</p>}

      <section className="grid gap-3 md:grid-cols-3">
        <Stat label="Mode" value="PAPER SIMULATION" detail="Virtual ledger only. Not an on-chain fill." />
        <Stat label="Live trading flag" value={data?.flags.liveTradingRequested ? "Requested, still unwired" : "Off"} detail="Server refuses live execution either way." />
        <Stat label="Auto Pilot live flag" value={data?.flags.autopilotLiveRequested ? "Requested, still unwired" : "Off"} detail="No worker is connected to funds." />
      </section>

      <section className="rounded-md border p-4">
        <h2 className="text-lg font-semibold">Wallet session</h2>
        <p className="mt-1 text-sm text-muted-foreground">A connected wallet is not enough. Consent is stored only for a verified paper-trading session.</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {(data?.gaps ?? []).map((gap) => (
            <li key={gap}>{gap}</li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <WalletButton />
          <Button type="button" disabled={!isConnected || busy || !data} onClick={() => signIn().catch((error: Error) => setNotice(error.message))}>
            Sign paper-trading session
          </Button>
          {data?.localDemoSessionAvailable && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => run(() => call("/api/trading/auth/dev-session", {}), "Local demo session started. This was not a wallet signature.")}>
              Local demo session
            </Button>
          )}
          {data?.session && (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => run(() => call("/api/trading/auth/logout", {}), "Session cleared.")}>
              Sign out
            </Button>
          )}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">{data?.session ? `Session wallet ${data.session.wallet}` : "No paper-trading session."}</p>
      </section>

      <section className="rounded-md border p-4">
        <h2 className="text-lg font-semibold">Consent</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Bundle {data?.bundleVersion ?? "…"}. These documents are placeholders for counsel, not final terms. Checking a box in the browser does not create a record until the server accepts it.
        </p>
        <div className="mt-4 grid gap-3 lg:grid-cols-3">
          {(data?.documents ?? []).map((doc) => (
            <article key={doc.id} className="rounded-md border bg-white/[0.02] p-3">
              <h3 className="font-medium">{doc.title}</h3>
              <p className="mt-1 text-[11px] uppercase tracking-wider text-amber-200">{doc.id} · {doc.version}</p>
              <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-muted-foreground">{doc.text}</pre>
            </article>
          ))}
        </div>
        <div className="mt-4 space-y-2">
          {(data?.acknowledgements ?? []).map((item) => (
            <label key={item.key} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={acks[item.key] === true}
                onChange={(event) => setAcks((current) => ({ ...current, [item.key]: event.target.checked }))}
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>
        <Button
          type="button"
          className="mt-4"
          disabled={busy || !data?.session || !data.acknowledgements.every((item) => acks[item.key])}
          onClick={() =>
            run(
              () =>
                call("/api/trading/consent", {
                  documents: data?.documents.map((doc) => ({ id: doc.id, version: doc.version })),
                  acknowledgements: Object.fromEntries((data?.acknowledgements ?? []).map((item) => [item.key, acks[item.key] === true])),
                }),
              "Consent recorded for this session wallet.",
            )
          }
        >
          Record consent on the server
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">{consentCurrent ? "Current consent is on record." : "Consent is missing or not current. Strategy actions stay blocked."}</p>
      </section>

      <section className="rounded-md border p-4">
        <h2 className="text-lg font-semibold">{strategy?.name ?? "Strategy"}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{strategy?.summary}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          Provisional caps, not loss guarantees: 5% max single buy, 25% max pool exposure, 3% daily halt, 10% drawdown halt, 7-day authorization. You can tighten these. You cannot loosen them.
        </p>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <Field label="Approved pool (address or pair id)">
            <Input value={pairId} onChange={(event) => setPairId(event.target.value.trim())} placeholder="0x…" />
          </Field>
          <Field label="Allocated virtual capital (paper USD)">
            <Input value={allocated} onChange={(event) => setAllocated(event.target.value)} inputMode="decimal" />
          </Field>
          {Object.entries(limits).map(([key, value]) => (
            <Field key={key} label={key}>
              <Input value={value} onChange={(event) => setLimits((current) => ({ ...current, [key]: event.target.value }))} inputMode="numeric" />
            </Field>
          ))}
        </div>
        <Button
          type="button"
          className="mt-4"
          disabled={busy || !consentCurrent || !strategy || !pairId}
          onClick={() =>
            run(
              () =>
                call("/api/trading/authorizations", {
                  strategyId: strategy?.id,
                  strategyVersion: strategy?.version,
                  allocatedUsd: allocated,
                  approvedPairIds: [pairId],
                  policy,
                }),
              "Paper strategy authorized. Live trading was not enabled.",
            )
          }
        >
          Authorize paper strategy
        </Button>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Strategy status</h2>
        {authorizations.length === 0 && <p className="text-sm text-muted-foreground">No paper strategy for this session yet.</p>}
        {authorizations.map((authorization) => {
          const account = data?.desk?.accounts.find((item) => item.authorizationId === authorization.id);
          return (
            <article key={authorization.id} className="rounded-md border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">
                    {authorization.strategyId} v{authorization.strategyVersion}
                  </p>
                  <p className="text-xs text-muted-foreground">Expires {new Date(authorization.expiresAt).toLocaleString()} · {authorization.policy.approvedPairIds.join(", ")}</p>
                </div>
                <span className={cn("rounded px-2 py-1 text-xs font-semibold", authorization.status === "ACTIVE" ? "bg-emerald-500/15 text-emerald-200" : "bg-amber-500/15 text-amber-100")}>
                  {authorization.status}
                  {authorization.haltCode ? ` · ${authorization.haltCode}` : ""}
                </span>
              </div>
              <p className="mt-3 text-sm">
                Virtual cash {account ? `$${formatUsdMicro(BigInt(account.cashUsdMicro))}` : "—"} of ${formatUsdMicro(BigInt(authorization.allocatedUsdMicro))} paper USD
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" disabled={busy || authorization.status === "PAUSED" || authorization.status === "STOPPED" || authorization.status === "EXPIRED"} onClick={() => run(() => call(`/api/trading/authorizations/${authorization.id}/pause`, {}), "Paper strategy paused.")}>
                  Pause
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={busy || authorization.status === "ACTIVE" || authorization.status === "STOPPED" || authorization.status === "EXPIRED"} onClick={() => run(() => call(`/api/trading/authorizations/${authorization.id}/resume`, {}), "Paper strategy resumed.")}>
                  Resume
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={busy || authorization.status === "STOPPED"} onClick={() => run(() => call(`/api/trading/authorizations/${authorization.id}/stop`, {}), "Paper strategy stopped.")}>
                  Stop
                </Button>
              </div>
              {mode === "autopilot" ? (
                <div className="mt-4 flex flex-wrap items-end gap-2">
                  <Field label="Simulated buy (paper USD)">
                    <Input value={notional} onChange={(event) => setNotional(event.target.value)} inputMode="decimal" className="w-40" />
                  </Field>
                  <Button
                    type="button"
                    disabled={busy || authorization.status !== "ACTIVE"}
                    onClick={() =>
                      run(
                        () =>
                          call("/api/trading/intents", {
                            authorizationId: authorization.id,
                            pairId: authorization.policy.approvedPairIds[0],
                            side: "BUY",
                            notionalUsd: notional,
                            idempotencyKey: `cycle-${crypto.randomUUID()}`,
                            execution: "paper",
                          }),
                        "Paper cycle finished. Check the activity for a simulated fill or a recorded rejection.",
                      )
                    }
                  >
                    Run simulated paper cycle
                  </Button>
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap items-end gap-2">
                  <Field label="Proposal notional (paper USD)">
                    <Input value={notional} onChange={(event) => setNotional(event.target.value)} inputMode="decimal" className="w-40" />
                  </Field>
                  <Button
                    type="button"
                    disabled={busy || authorization.status !== "ACTIVE"}
                    onClick={() =>
                      run(
                        () =>
                          call("/api/trading/proposals", {
                            authorizationId: authorization.id,
                            pairId: authorization.policy.approvedPairIds[0],
                            side: "BUY",
                            notionalUsd: notional,
                          }),
                        "Proposal prepared. No paper fill yet.",
                      )
                    }
                  >
                    Prepare proposal
                  </Button>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {mode === "agent" && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Proposals</h2>
          {(data?.desk?.proposals ?? []).length === 0 && <p className="text-sm text-muted-foreground">No proposals yet.</p>}
          {(data?.desk?.proposals ?? []).map((proposal) => (
            <article key={proposal.id} className="rounded-md border p-4 text-sm">
              <p className="font-medium">
                {proposal.side} · {proposal.status} · checklist {proposal.eligibilityVerdict}
              </p>
              <p className="mt-2 text-muted-foreground">{proposal.rationale}</p>
              {proposal.status === "PROPOSED" && (
                <div className="mt-3 flex gap-2">
                  <Button type="button" size="sm" disabled={busy} onClick={() => run(() => call(`/api/trading/proposals/${proposal.id}/approve`, {}), "Approval submitted. The result is a paper simulation or a recorded rejection.")}>
                    Approve paper proposal
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => run(() => call(`/api/trading/proposals/${proposal.id}/reject`, {}), "Proposal rejected. Nothing was simulated.")}>
                    Reject
                  </Button>
                </div>
              )}
            </article>
          ))}
        </section>
      )}

      <section className="rounded-md border p-4">
        <h2 className="text-lg font-semibold">Simulated activity</h2>
        <p className="mt-1 text-xs text-muted-foreground">Rows labeled paper are ledger entries. A `paper:` reference is not a transaction hash.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">Kind</th>
                <th className="py-2">What happened</th>
              </tr>
            </thead>
            <tbody>
              {(data?.desk?.activity ?? []).map((event) => (
                <tr key={event.id} className="border-t border-white/10 align-top">
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{new Date(event.createdAt).toLocaleString()}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{event.kind}</td>
                  <td className="py-2">{event.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(data?.desk?.activity ?? []).length === 0 && <p className="text-sm text-muted-foreground">No paper activity yet.</p>}
        </div>
        {(data?.desk?.intents ?? []).length > 0 && (
          <>
            <h3 className="mt-4 text-sm font-medium">Paper trade intents</h3>
            <ul className="mt-2 space-y-2 text-xs text-muted-foreground">
            {data?.desk?.intents.map((intent) => (
              <li key={intent.id}>
                {intent.settlementKind} {intent.status} {intent.side} {intent.pairId.slice(0, 10)}… {intent.simulatedFillRef ?? intent.rejectionCode} {intent.rejectionReason ?? ""}
              </li>
            ))}
          </ul>
          </>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 font-medium">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-xs text-muted-foreground">
      {label}
      <div className="mt-1">{children}</div>
    </label>
  );
}
