import type { TradingSystem } from "../system.ts";

export async function runWorker(system: TradingSystem, signal: AbortSignal, log: (line: string) => void = console.error): Promise<void> {
  log(`pairfi-trading-worker listening on ${system.flags.databasePath} every ${system.flags.workerPollMs}ms`);
  while (!signal.aborted) {
    try {
      const results = await system.engine.tickAll();
      for (const result of results) {
        if (result.action === "hold" || result.action === "idle" || result.action === "duplicate") continue;
        log(`${result.agentId ?? "-"} ${result.action} ${result.order?.id ?? ""} ${result.reason ?? result.order?.status ?? ""}`.trim());
      }
    } catch (error) {
      log(`worker tick failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    await sleep(system.flags.workerPollMs, signal);
  }
  log("pairfi-trading-worker stopped");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal.aborted) {
      clearTimeout(timer);
      resolve();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
