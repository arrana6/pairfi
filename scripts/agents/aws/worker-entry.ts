// Retain one copy of AsyncLocalStorage with the canonical scheduler bundle.
export { startAgentWorker } from '../worker';
import { agentsPreviewHost } from '../../../lib/agents/live/service';
export function withWorkerPreviewHost<T>(host: string, action: () => T): T {
  return agentsPreviewHost.run(host, action);
}
