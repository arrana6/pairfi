import { pathToFileURL } from 'node:url';
import { applyConfig, credentialConfig } from './config.mjs';

export async function main() {
  const config = credentialConfig();
  if (process.argv.includes('--check-config')) { console.log('Worker isolation configuration: PASS (no worker started)'); return; }
  applyConfig(config);
  // Worker cannot authenticate as the API or impersonate an HTTP caller.
  delete process.env.PAIRFI_AGENTS_API_TOKEN;
  const { startAgentWorker, withWorkerPreviewHost } = await import('./worker.mjs');
  const worker = withWorkerPreviewHost(config.PAIRFI_AGENTS_PREVIEW_HOST, () => startAgentWorker());
  const stop = () => { worker.stop(); process.exitCode = 0; };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error('AWS worker bootstrap failed; credentials suppressed.'); process.exitCode = 1; });
}
