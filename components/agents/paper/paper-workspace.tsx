"use client";

import { useMemo, useState } from "react";
import { classifyPool, indexedMarket, type PoolEvidence } from "@/lib/agents/paper/eligibility";
import { approveCopilotProposal, createAuthorization, prepareCopilotProposal, recordConsent, setRunStatus, simulateAutopilot } from "@/lib/agents/paper/engine";
import { MemoryPaperStore } from "@/lib/agents/paper/memory-store";
import { LEGAL_DOCUMENTS, REQUIRED_ACKS } from "@/lib/agents/paper/legal";
import { formatUsdMicro } from "@/lib/agents/paper/units";

const FIXTURE_OWNER = `usr_${"ab".repeat(32)}`;
const POOL = "0x1111111111111111111111111111111111111111";
const TOKEN = "0x2222222222222222222222222222222222222222";

/**
 * Fixture paper workspace. It runs the paper engine in the browser.
 * It does not read a wallet, sign, or call a chain.
 */
export function PaperWorkspace({ mode }: { mode: "copilot" | "autopilot" }) {
  const store = useMemo(() => new MemoryPaperStore(), []);
  const ctx = useMemo(() => {
    let n = 0;
    return { newId: () => `fixture-${++n}` };
  }, []);
  const [notice, setNotice] = useState("Fixture preview. Not a wallet session. No funds move. Chain execution stays locked.");
  const [consented, setConsented] = useState(false);
  const [authId, setAuthId] = useState<string | null>(null);
  const [status, setStatus] = useState("NONE");
  const [cash, setCash] = useState("1000000000");
  const [proposalId, setProposalId] = useState<string | null>(null);
  const [acks, setAcks] = useState<Record<string, boolean>>({});
  const now = useMemo(() => new Date("2026-12-09T12:00:00.000Z"), []);

  async function refresh(id: string) {
    const row = await store.getAuthorization(id);
    const account = await store.getAccount(id);
    if (row) setStatus(row.status);
    if (account) setCash(account.cashUsdMicro);
  }

  async function consent() {
    const result = await recordConsent(store, ctx, { ownerId: FIXTURE_OWNER, acknowledgements: acks, now });
    setNotice(result.ok ? "Fixture consent recorded for a placeholder legal bundle." : result.message);
    if (result.ok) setConsented(true);
  }

  async function authorize() {
    const result = await createAuthorization(store, ctx, {
      ownerId: FIXTURE_OWNER,
      slug: mode === "copilot" ? "trade-copilot" : "autonomous-trader",
      allocatedUsd: "1000",
      policy: { slippageBps: 0 },
      approvedPoolIds: [POOL],
      approvedTokenAddresses: [TOKEN],
      now,
    });
    setNotice(result.ok ? "Paper strategy authorized. Live trading was not enabled." : result.message);
    if (result.ok) {
      setAuthId(result.authorization.id);
      await refresh(result.authorization.id);
    }
  }

  async function cycle() {
    if (!authId) return;
    const evidence: PoolEvidence = indexedMarket(POOL);
    const result = await simulateAutopilot(store, ctx, {
      ownerId: FIXTURE_OWNER,
      authorizationId: authId,
      poolId: POOL,
      tokenAddress: TOKEN,
      notionalUsd: "10",
      idempotencyKey: `cycle-${ctx.newId()}`,
      execution: "paper",
      evidence,
      now,
    });
    const verdict = classifyPool(evidence, now).verdict;
    setNotice(result.ok ? "Paper fill recorded." : `${result.message} Checklist ${verdict}.`);
    await refresh(authId);
  }

  async function prepare() {
    if (!authId) return;
    const result = await prepareCopilotProposal(store, ctx, {
      ownerId: FIXTURE_OWNER,
      authorizationId: authId,
      poolId: POOL,
      tokenAddress: TOKEN,
      notionalUsd: "10",
      evidence: indexedMarket(POOL),
      now,
    });
    setNotice(result.ok ? "Paper proposal prepared. Cash is unchanged until you approve it." : result.message);
    if (result.ok) setProposalId(result.proposal.id);
  }

  async function approve() {
    if (!proposalId) return;
    const result = await approveCopilotProposal(store, ctx, { ownerId: FIXTURE_OWNER, proposalId, evidence: indexedMarket(POOL), now });
    setNotice(result.ok ? "Paper proposal approved as a simulation." : result.message);
    if (authId) await refresh(authId);
  }

  async function run(action: "pause" | "stop") {
    if (!authId) return;
    const result = await setRunStatus(store, { ownerId: FIXTURE_OWNER, authorizationId: authId, action, now });
    setNotice(result.ok ? `Paper strategy ${action}d.` : result.message);
    await refresh(authId);
  }

  return (
    <div data-paper-workspace className="space-y-4 rounded-md border border-pf-line bg-pf-ink-1 p-4 text-pf-fg-1">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-pf-warn">Paper / demo fixture</p>
      <h2 className="text-lg font-medium">{mode === "copilot" ? "Trade Copilot paper proposals" : "Auto Pilot paper strategy"}</h2>
      <p className="text-sm text-pf-fg-2">{notice}</p>
      <p className="text-xs text-pf-fg-3">Fixture owner {FIXTURE_OWNER.slice(0, 12)}… · virtual cash ${formatUsdMicro(BigInt(cash))} · status {status}. An indexed pool is not eligible.</p>
      <ul className="space-y-1 text-xs text-pf-fg-3">
        {LEGAL_DOCUMENTS.map((doc) => (
          <li key={doc.id}>{doc.title}: {doc.text}</li>
        ))}
      </ul>
      <div className="space-y-2">
        {REQUIRED_ACKS.map((key) => (
          <label key={key} className="flex items-start gap-2 text-xs text-pf-fg-2">
            <input type="checkbox" checked={acks[key] === true} onChange={(event) => setAcks((current) => ({ ...current, [key]: event.target.checked }))} />
            <span>{key}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={consented} onClick={() => void consent()}>Record paper consent</button>
        <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!consented || Boolean(authId)} onClick={() => void authorize()}>Authorize paper strategy</button>
        {mode === "autopilot" ? <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!authId || status !== "ACTIVE"} onClick={() => void cycle()}>Run paper cycle</button> : null}
        {mode === "copilot" ? <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!authId} onClick={() => void prepare()}>Prepare paper proposal</button> : null}
        {mode === "copilot" ? <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!proposalId} onClick={() => void approve()}>Approve paper proposal</button> : null}
        <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!authId || status !== "ACTIVE"} onClick={() => void run("pause")}>Pause paper strategy</button>
        <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!authId || status === "STOPPED"} onClick={() => void run("stop")}>Stop paper strategy</button>
      </div>
    </div>
  );
}
