"use client";

import { useMemo, useState } from "react";
import { indexedMarket } from "@/lib/agents/paper/eligibility";
import { approveCopilotProposal, createAuthorization, prepareCopilotProposal, recordConsent, rejectCopilotProposal, setRunStatus, simulateAutopilot } from "@/lib/agents/paper/engine";
import { MemoryPaperStore } from "@/lib/agents/paper/memory-store";
import { ACK_LABELS, LEGAL_DOCUMENTS, REQUIRED_ACKS } from "@/lib/agents/paper/legal";
import { formatUsdMicro } from "@/lib/agents/paper/units";

const DEMO_OWNER = `usr_${"ab".repeat(32)}`;
const DEMO_POOL = "0x1111111111111111111111111111111111111111";
const DEMO_TOKEN = "0x2222222222222222222222222222222222222222";

/**
 * Non-persistent browser demo. Nothing here is the signed-in account.
 */
export function PaperWorkspace({ mode }: { mode: "copilot" | "autopilot" }) {
  const store = useMemo(() => new MemoryPaperStore(), []);
  const ctx = useMemo(() => {
    let n = 0;
    return { newId: () => `demo-${++n}` };
  }, []);
  const [notice, setNotice] = useState("Nothing has been saved. This demo forgets everything when you leave the page.");
  const [consented, setConsented] = useState(false);
  const [authId, setAuthId] = useState<string | null>(null);
  const [status, setStatus] = useState("Not started");
  const [cash, setCash] = useState("1000000000");
  const [proposalId, setProposalId] = useState<string | null>(null);
  const [proposalState, setProposalState] = useState("No proposal yet");
  const [acks, setAcks] = useState<Record<string, boolean>>({});
  const now = useMemo(() => new Date("2026-12-09T12:00:00.000Z"), []);

  async function refresh(id: string) {
    const row = await store.getAuthorization(id);
    const account = await store.getAccount(id);
    if (row) setStatus(row.status === "ACTIVE" ? "Running" : row.status === "PAUSED" ? "Paused" : row.status === "STOPPED" ? "Stopped" : row.status === "HALTED" ? "Halted" : row.status);
    if (account) setCash(account.cashUsdMicro);
  }

  async function consent() {
    const result = await recordConsent(store, ctx, { ownerId: DEMO_OWNER, acknowledgements: acks, now });
    setNotice(result.ok ? "Demo consent noted in this browser only. It is not saved to an account." : result.message);
    if (result.ok) setConsented(true);
  }

  async function ensureCopilot() {
    if (authId) return authId;
    const result = await createAuthorization(store, ctx, {
      ownerId: DEMO_OWNER,
      slug: "trade-copilot",
      allocatedUsd: "1000",
      policy: { slippageBps: 0 },
      approvedPoolIds: [DEMO_POOL],
      approvedTokenAddresses: [DEMO_TOKEN],
      now,
    });
    if (!result.ok) {
      setNotice(result.message);
      return null;
    }
    setAuthId(result.authorization.id);
    await refresh(result.authorization.id);
    return result.authorization.id;
  }

  async function authorize() {
    const result = await createAuthorization(store, ctx, {
      ownerId: DEMO_OWNER,
      slug: "autonomous-trader",
      allocatedUsd: "1000",
      policy: { slippageBps: 0 },
      approvedPoolIds: [DEMO_POOL],
      approvedTokenAddresses: [DEMO_TOKEN],
      now,
    });
    setNotice(result.ok ? "Demo strategy authorized in this browser only. Live trading stays off." : result.message);
    if (result.ok) {
      setAuthId(result.authorization.id);
      await refresh(result.authorization.id);
    }
  }

  async function cycle() {
    if (!authId) return;
    const result = await simulateAutopilot(store, ctx, {
      ownerId: DEMO_OWNER,
      authorizationId: authId,
      poolId: DEMO_POOL,
      tokenAddress: DEMO_TOKEN,
      notionalUsd: "10",
      idempotencyKey: `cycle-${ctx.newId()}`,
      execution: "paper",
      evidence: indexedMarket(DEMO_POOL),
      now,
    });
    setNotice(result.ok ? "A paper fill was recorded in this demo only." : result.message);
    await refresh(authId);
  }

  async function prepare() {
    const id = await ensureCopilot();
    if (!id) return;
    const result = await prepareCopilotProposal(store, ctx, {
      ownerId: DEMO_OWNER,
      authorizationId: id,
      poolId: DEMO_POOL,
      tokenAddress: DEMO_TOKEN,
      notionalUsd: "10",
      evidence: indexedMarket(DEMO_POOL),
      now,
    });
    setNotice(result.ok ? "A paper proposal is waiting for your approval. The demo balance has not changed." : result.message);
    if (result.ok) {
      setProposalId(result.proposal.id);
      setProposalState("Waiting for your approval");
    }
  }

  async function approve() {
    if (!proposalId || !authId) return;
    const result = await approveCopilotProposal(store, ctx, { ownerId: DEMO_OWNER, proposalId, evidence: indexedMarket(DEMO_POOL), now });
    setNotice(result.ok ? "The paper proposal was recorded in this demo only." : result.message);
    setProposalState(result.ok ? "Simulated" : "Not filled");
    await refresh(authId);
  }

  async function reject() {
    if (!proposalId) return;
    const result = await rejectCopilotProposal(store, { ownerId: DEMO_OWNER, proposalId, now });
    setNotice(result.ok ? "You rejected the paper proposal. Nothing was simulated." : result.message);
    if (result.ok) setProposalState("Rejected");
  }

  async function run(action: "pause" | "stop") {
    if (!authId) return;
    const result = await setRunStatus(store, { ownerId: DEMO_OWNER, authorizationId: authId, action, now });
    setNotice(result.ok ? (action === "pause" ? "The demo strategy is paused." : "The demo strategy is stopped.") : result.message);
    await refresh(authId);
  }

  return (
    <div data-paper-workspace className="space-y-4 rounded-md border border-pf-warn/50 bg-pf-ink-1 p-4 text-pf-fg-1">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-pf-warn">Non-persistent demo</p>
      <h2 className="text-lg font-medium">{mode === "copilot" ? "Paper trade proposals" : "Paper strategy"}</h2>
      <div className="rounded-md border border-pf-warn/40 bg-pf-warn/10 p-3 text-sm text-pf-fg-1">
        <p className="font-medium">This is simulated paper only. No real funds move.</p>
        <p className="mt-1 text-pf-fg-2">Consent, strategies, and balances on this page are not saved to your account. Real trading can lose money, including all of the capital you later commit. These limits do not cap real losses.</p>
      </div>
      <p className="text-sm text-pf-fg-2">{notice}</p>
      <p className="text-xs text-pf-fg-3">Demo id demo-session-1. This is not a wallet address. Demo virtual cash ${formatUsdMicro(BigInt(cash))}. Status: {status}.</p>
      <ul className="space-y-2 text-xs text-pf-fg-2">
        {LEGAL_DOCUMENTS.map((doc) => (
          <li key={doc.id}><span className="font-medium text-pf-fg-1">{doc.title}. </span>{doc.text}</li>
        ))}
      </ul>
      <div className="space-y-2">
        {REQUIRED_ACKS.map((key) => (
          <label key={key} className="flex items-start gap-2 text-xs text-pf-fg-2">
            <input type="checkbox" checked={acks[key] === true} onChange={(event) => setAcks((current) => ({ ...current, [key]: event.target.checked }))} />
            <span>{ACK_LABELS[key]}</span>
          </label>
        ))}
      </div>
      {mode === "copilot" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={consented} onClick={() => void consent()}>Record paper consent</button>
            <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!consented} onClick={() => void prepare()}>Prepare paper proposal</button>
          </div>
          {proposalId ? (
            <div className="rounded-md border border-pf-line p-3 text-sm">
              <p>Proposal for the demo pool. Status: {proposalState}.</p>
              <p className="mt-1 text-xs text-pf-fg-3">An indexed demo pool is not eligible, so approval records a blocked paper entry.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={proposalState !== "Waiting for your approval"} onClick={() => void approve()}>Approve paper proposal</button>
                <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={proposalState !== "Waiting for your approval"} onClick={() => void reject()}>Reject paper proposal</button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          <ul className="space-y-1 text-sm text-pf-fg-2">
            <li>Maximum single buy: 5% of the demo allocation.</li>
            <li>Maximum exposure: 20% per demo token and 20% per demo pool.</li>
            <li>Daily loss halt: 3%. Strategy drawdown halt: 10%.</li>
            <li>Authorization lasts 7 days unless you choose a shorter time.</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={consented} onClick={() => void consent()}>Record paper consent</button>
            <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!consented || Boolean(authId)} onClick={() => void authorize()}>Authorize paper strategy</button>
            <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={status !== "Running"} onClick={() => void cycle()}>Run paper cycle</button>
            <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={status !== "Running"} onClick={() => void run("pause")}>Pause paper strategy</button>
            <button type="button" className="rounded-md border border-pf-line px-3 py-2 text-sm" disabled={!authId || status === "Stopped"} onClick={() => void run("stop")}>Stop paper strategy</button>
          </div>
        </div>
      )}
    </div>
  );
}
