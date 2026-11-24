import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { personalSign } from "../src/adapters/wallet/signature.ts";
import { TEST_MARKET_WETH } from "../src/domain/robinhood.ts";
import { tempSystem } from "./helpers.ts";

const ctx = tempSystem();
after(() => ctx.system.close());

describe("trade copilot", () => {
  it("attaches fixture evidence and waits for a signature before execution", async () => {
    const before = ctx.system.venue.submissions;
    const proposal = await ctx.system.engine.propose({
      pairId: TEST_MARKET_WETH,
      side: "BUY",
      notionalUsd: "80",
      slippageBps: 50,
    });
    assert.equal(proposal.autoExecute, false);
    assert.equal(proposal.status, "PROPOSED");
    assert.equal(proposal.evidence.fixtureLabel, "evidence.engine.pending.v1");
    assert.equal(proposal.evidence.source, "fixture");
    assert.ok(proposal.evidence.signals.length > 0);
    assert.ok(proposal.evidence.citations.length > 0);
    assert.ok(proposal.evidence.riskNotes.length > 0);
    assert.equal(ctx.system.venue.submissions, before);

    const { message } = ctx.system.engine.intentForQuote(proposal.quote.quoteId, ctx.wallet);
    const order = ctx.system.engine.executeSigned({
      mode: "copilot",
      quoteId: proposal.quote.quoteId,
      proposalId: proposal.proposalId,
      wallet: ctx.wallet,
      signature: personalSign(message, ctx.key),
    });
    assert.equal(order.status, "SETTLED");
    assert.equal(order.mode, "copilot");
    assert.equal((order.evidence as { fixtureLabel: string }).fixtureLabel, "evidence.engine.pending.v1");
    assert.equal(ctx.system.venue.submissions, before + 1);
    const audit = ctx.system.engine.listAudit({ entityId: proposal.proposalId }).map((row) => row.action);
    assert.ok(audit.includes("copilot.proposed"));
  });
});
