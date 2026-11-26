/**
 * PairFi monitoring worker CLI.
 *
 * Disabled by default. Does not auto-start from Next.js.
 * Safe modes:
 *   --check-config   validate gate + Evidence URL shape; never opens a pool; never starts polling
 *   (no args)        refused unless PAIRFI_MONITORING_WORKER_ENABLED=1
 *
 * Even when enabled, this entry refuses to start a long-running loop unless
 * PAIRFI_MONITORING_WORKER_START=1 is also set. That second gate keeps local
 * validation from accidentally running evaluations against a live Evidence DB.
 *
 * No trading. No wallet signing. Evidence DB only (pairfi_evidence_dev).
 */
import { pathToFileURL } from "node:url";
import {
  checkMonitoringWorkerConfig,
  createMonitoringWorker,
  monitoringWorkerEnabled,
} from "../../lib/intelligence/monitoring";

function main(): void {
  if (process.argv.includes("--check-config")) {
    const result = checkMonitoringWorkerConfig(process.env);
    console.log(result.message);
    process.exitCode = result.message.includes("FAIL") ? 1 : 0;
    return;
  }

  if (!monitoringWorkerEnabled(process.env)) {
    console.error("Monitoring worker is disabled by default. Use --check-config or set PAIRFI_MONITORING_WORKER_ENABLED=1.");
    process.exitCode = 1;
    return;
  }

  if (process.env.PAIRFI_MONITORING_WORKER_START !== "1") {
    console.error(
      "Monitoring worker is enabled but start is refused without PAIRFI_MONITORING_WORKER_START=1. No evaluations ran.",
    );
    process.exitCode = 1;
    return;
  }

  if (process.env.VERCEL === "1") {
    console.error("Monitoring worker cannot run on the hosted Vercel web runtime.");
    process.exitCode = 1;
    return;
  }

  const worker = createMonitoringWorker();
  const pollMs = Number(process.env.PAIRFI_MONITORING_WORKER_POLL_MS ?? 30_000);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const tick = async () => {
    try {
      const result = await worker.tick();
      if (!result.ran) console.error(`Monitoring tick skipped: ${result.reason ?? "unknown"}`);
      else console.log(`Monitoring tick ok processed=${result.batch?.processed ?? 0} inserted=${result.batch?.inserted ?? 0}`);
    } catch (error) {
      console.error("Monitoring tick failed; retrying on the next poll.", error instanceof Error ? error.message : "");
    }
    if (!stopped) timer = setTimeout(() => void tick(), Number.isFinite(pollMs) && pollMs >= 5_000 ? pollMs : 30_000);
  };

  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    process.exitCode = 0;
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  void tick();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
