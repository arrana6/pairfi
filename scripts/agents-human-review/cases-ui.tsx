import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProposalDetailView, RejectDialog } from "../../components/agents/live/review/proposal-detail";
import { ReviewQueueView } from "../../components/agents/live/review/review-queue";
import { listReviewQueue } from "../../lib/agents/live/review/service";
import { UNSUPPORTED_LABEL } from "../../lib/agents/live/review/policy";
import { approveNow, submitManual } from "./cases-a";
import { action, createHarness, detailAs, OWNER_A } from "./fixtures";

const root = new URL("../../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const noop = () => undefined;

export const casesUi: [string, string, () => Promise<void>][] = [
  ["A32", "Mobile/keyboard owner, reviewer and creator journeys stay accessible and honest", async () => {
    const h = createHarness();
    const emptyData = await listReviewQueue(h.deps, h.reviewer(), {});
    assert.match(html(<ReviewQueueView status="loading" data={null} filtersActive={false} />), /role="status"[^>]*>Loading review queue/);
    assert.match(html(<ReviewQueueView status="ready" data={emptyData} filtersActive={false} />), /No proposals need review\./);
    assert.match(html(<ReviewQueueView status="ready" data={emptyData} filtersActive />), /No proposals match these filters\./);
    const outage = html(<ReviewQueueView status="unavailable" data={null} filtersActive={false} error="storage" />);
    assert.match(outage, /role="alert"/);
    assert.match(outage, /This is an outage, not an empty queue\./);
    assert.doesNotMatch(outage, /No proposals need review/);
    assert.match(html(<ReviewQueueView status="unauthorized" data={null} filtersActive={false} />), /SUPER_ADMIN or ASSET_MANAGER/);
    assert.match(html(<ReviewQueueView status="session-expired" data={null} filtersActive={false} />), /href="\/admin\?next=\/agents\/review"/);

    const { proposalId } = await submitManual(h);
    const unsupported = await submitManual(h, OWNER_A, { action: action({ kind: "EXTERNAL_POOL", method: null, external: { chainId: 1, venueId: "uni", poolId: "p", assetSide: "base", window: "24h" } }) });
    const data = await listReviewQueue(h.deps, h.reviewer(), {});
    const list = html(<ReviewQueueView status="ready" data={data} filtersActive={false} />);
    assert.match(list, /<ul aria-label="Agents review queue"/);
    assert.doesNotMatch(list, /<table/, "mobile layout does not depend on a wide table");
    assert.match(list, /State: PENDING/, "text status in addition to color");
    const stale = html(<ReviewQueueView status="unavailable" data={null} staleRows={data.rows} filtersActive={false} />);
    assert.match(stale, /data-stale="true"/);
    assert.match(stale, /Actions are disabled/);

    const pending = await detailAs(h, h.reviewer(), proposalId, 1);
    const reviewerHtml = html(<ProposalDetailView detail={pending} onRefresh={noop} onApprove={noop} onOpenReject={noop} />);
    for (const label of ["Refresh checks", "Approve proposal", "Reject proposal"]) assert.match(reviewerHtml, new RegExp(`<button[^>]*aria-describedby="[a-z-]+"[^>]*>${label}</button>`), label);
    assert.match(reviewerHtml, /aria-live="polite"/);
    assert.match(reviewerHtml, /&lt;script&gt;/, "agent text is inert");
    assert.doesNotMatch(reviewerHtml, /<script>/);
    const ownerHtml = html(<ProposalDetailView detail={await detailAs(h, h.owner(OWNER_A), proposalId, 1)} />);
    assert.doesNotMatch(ownerHtml, /Approve proposal/, "owner gets no reviewer controls");

    await approveNow(h, proposalId);
    const approved = await detailAs(h, h.reviewer(), proposalId, 1);
    const approvedHtml = html(<ProposalDetailView detail={approved} message="Proposal approved for creator review. Nothing was signed." />);
    assert.match(approvedHtml, /Trading is locked in this preview/);
    assert.match(approvedHtml, /Approved for creator review \(not signed, not executed\)/);
    for (const banned of [/\bSigned\b/, /\bExecuted\b/, /Market created/]) assert.doesNotMatch(approvedHtml, banned);
    assert.match(approvedHtml, /<button[^>]*disabled=""[^>]*>Approve proposal<\/button>/, "no misleading action after decision");

    const unsupportedHtml = html(<ProposalDetailView detail={await detailAs(h, h.creator(), unsupported.proposalId, 1)} />);
    assert.match(unsupportedHtml, new RegExp(UNSUPPORTED_LABEL));
    assert.doesNotMatch(unsupportedHtml, /Open PairFi action|Approve proposal/);

    const dialog = html(<RejectDialog open code="" text="" onCode={noop} onText={noop} onSubmit={noop} onClose={noop} error="Decision status unknown—checking" />);
    assert.match(dialog, /role="dialog"/);
    assert.match(dialog, /aria-modal="true"/);
    assert.match(dialog, /<label for="reject-code">/);
    assert.match(dialog, /<label for="reject-text">/);
    assert.match(dialog, /maxLength="280"/);
    assert.match(dialog, /aria-live="polite">0\/280/);
    assert.match(dialog, /role="alert">Decision status unknown—checking/);
    assert.match(dialog, /<button type="button" disabled="">Reject proposal<\/button>/);

    const detailClient = source("components/agents/live/review/proposal-detail.tsx");
    assert.match(detailClient, /\/agents\?next=\$\{encodeURIComponent\(/, "sign-in return preserves destination");
    assert.match(detailClient, /e\.key === "Escape"/, "keyboard dismiss");
    assert.match(detailClient, /rejectButton\.current\?\.focus\(\)/, "focus return");
    assert.match(detailClient, /Decision status unknown—checking/);
    assert.match(detailClient, /window\.confirm\(`\$\{detail\.confirmation\}/, "approval confirmation repeats the contract");
    assert.match(source("components/admin/admin-shell.tsx"), /href: "\/agents\/review", label: "Agents review"/);
    for (const page of ["app/(public)/agents/review/page.tsx", "app/(public)/agents/review/[proposalId]/page.tsx", "app/(public)/agents/proposals/[proposalId]/page.tsx"]) assert.ok(existsSync(new URL(page, root)), page);
  }],
];
