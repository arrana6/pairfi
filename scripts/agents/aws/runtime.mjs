import { isMainModule } from './entrypoint.mjs';
import { applyConfig, credentialConfig } from './config.mjs';

export async function main() {
  const config = credentialConfig();
  if (process.argv.includes('--check-config')) { console.log('API isolation configuration: PASS (no service started)'); return; }
  applyConfig(config);
  const { startAgentsServer } = await import('./server.mjs');
  const server = startAgentsServer();
  const stop = () => server.close(() => { process.exitCode = 0; });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
if (isMainModule(import.meta.url)) {
  main().catch(() => { console.error('AWS API bootstrap failed; credentials suppressed.'); process.exitCode = 1; });
}
