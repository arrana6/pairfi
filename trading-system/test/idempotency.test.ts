import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { PaperVenue } from "../src/adapters/venue/paper.ts";
import type { FillReceipt, SubmitRequest } from "../src/adapters/venue/types.ts";
import { TradingEngine } from "../src/engine/trading-engine.ts";
import { rootDir } from "../src/paths.ts";
import { armAgent, primeEntry, tempSystem } from "./helpers.ts";

describe("idempotency", () => {
  it("resumes a durable fill after a crash without a second submission", async () => {
    const ctx = tempSystem();
    try {
      const crashing = new CrashAfterFillVenue(ctx.system.store);
      const engine = new TradingEngine(ctx.system.store, ctx.system.discovery, ctx.system.evidence, crashing, ctx.system.flags);
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "crash" });
      primeEntry(ctx.system);
      await assert.rejects(() => engine.evaluateAgent(agentId), /killed after durable fill/);
      assert.equal(ctx.system.store.countFills(), 1);
      assert.equal(ctx.system.store.listOrders({ agentId })[0]?.status, "SUBMITTING");

      const restarted = new TradingEngine(ctx.system.store, ctx.system.discovery, ctx.system.evidence, crashing, ctx.system.flags);
      const resumed = await restarted.evaluateAgent(agentId);
      assert.equal(resumed.order?.status, "SETTLED");
      assert.equal(ctx.system.store.countFills(), 1);
      assert.equal(crashing.submissions, 1);
      const held = await restarted.evaluateAgent(agentId);
      assert.equal(held.action, "hold");
      assert.equal(ctx.system.store.countFills(), 1);
    } finally {
      ctx.system.close();
    }
  });

  it("a restarted worker process does not submit a second entry", { timeout: 20_000 }, async () => {
    const ctx = tempSystem();
    const workers: ChildProcess[] = [];
    try {
      const agentId = armAgent(ctx.system, ctx.wallet, ctx.key, { name: "process" });
      primeEntry(ctx.system);
      const first = startWorker(ctx.system.flags.databasePath);
      workers.push(first);
      await waitFor(() => ctx.system.store.listOrders({ agentId }).some((order) => order.status === "SETTLED"));
      assert.equal(ctx.system.store.countFills(), 1);
      await stopChild(first);
      const second = startWorker(ctx.system.flags.databasePath);
      workers.push(second);
      await delay(1500);
      await stopChild(second);
      assert.equal(ctx.system.store.countFills(), 1);
      assert.equal(ctx.system.store.listOrders({ agentId }).length, 1);
    } finally {
      await Promise.all(workers.map((worker) => stopChild(worker)));
      ctx.system.close();
    }
  });
});

class CrashAfterFillVenue extends PaperVenue {
  override submit(request: SubmitRequest): FillReceipt {
    super.submit(request);
    throw new Error("killed after durable fill");
  }
}

function startWorker(dbPath: string): ChildProcess {
  return spawn(process.execPath, ["--experimental-strip-types", path.join(rootDir, "src", "cli.ts"), "worker"], {
    cwd: rootDir,
    env: {
      ...process.env,
      PAIRFI_TS_DATABASE_PATH: dbPath,
      PAIRFI_TS_WORKER_POLL_MS: "150",
      PAIRFI_TS_EXECUTION_MODE: "paper",
      PAIRFI_TS_LIVE_AUTONOMOUS: "false",
      PAIRFI_TS_DISCOVERY_SOURCE: "fixture",
      PAIRFI_TS_EVIDENCE_SOURCE: "fixture",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 10_000) {
    if (predicate()) return;
    await delay(50);
  }
  throw new Error("worker did not settle the entry");
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve();
    }, 3_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
