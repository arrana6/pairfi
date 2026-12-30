import { pathToFileURL } from "node:url";
import { agentsDatabaseUrl } from "@/lib/agents/db";
import { createDurableStrategyScheduler } from "@/lib/agents/strategy";
import { deliverAgentEmails, type AgentEmailProvider } from "@/lib/agents/runtime/notifications";

/** Long-lived read-only application worker. Run under a process supervisor. */
export function startAgentWorker(input: { pollMs?: number; emailProvider?: AgentEmailProvider } = {}) {
  agentsDatabaseUrl(); // No ephemeral fallback in the recurring runtime.
  const pollMs = input.pollMs ?? Number(process.env.AGENTS_POLL_MS ?? 30_000);
  const scheduler = createDurableStrategyScheduler();
  const stopScheduler = scheduler.start(pollMs, () => console.error("Agents scheduler tick failed; retrying on the next poll."));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mail = async () => {
    try { await deliverAgentEmails(input.emailProvider); } catch { console.error("Agents email dispatch failed; retrying on the next poll."); }
    if (!stopped) timer = setTimeout(() => void mail(), pollMs);
  };
  void mail();
  return { stop() { stopped = true; stopScheduler.stop(); if (timer) clearTimeout(timer); } };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const worker = startAgentWorker();
  const stop = () => { worker.stop(); process.exitCode = 0; };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
