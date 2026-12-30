import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

export const PREVIEW_HOST = 'pairfi-git-integration-pairfi-terminal-next-me-deb8.vercel.app';
export const DATABASE = 'pairfi_terminal_agents_preview';
const required = [
  'AGENTS_DATABASE_URL', 'TRANSFER_DATABASE_URL',
  'PAIRFI_NATIVE_API_URL', 'PAIRFI_NATIVE_API_TOKEN',
  'PAIRFI_DISCOVERY_API_URL', 'PAIRFI_DISCOVERY_API_TOKEN',
  'PAIRFI_AGENTS_PREVIEW_HOST', 'AGENTS_POLL_MS',
  'NEXT_PUBLIC_CHAIN_ID', 'NEXT_PUBLIC_RPC_URL',
];
// Optional DYOR Phase 1 keys: exact-host allowlist (lib/agents/live/allowed-hosts.ts) and the
// process-local report cache / build cap (lib/intel/report-cache.ts). Absent keys keep safe defaults.
const optional = ['PAIRFI_AGENTS_ALLOWED_HOSTS', 'PAIRFI_DYOR_CACHE_TTL_MS', 'PAIRFI_AGENTS_DYOR_MAX_INFLIGHT'];
const allowed = new Set([...required, ...optional]);
const EXACT_HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const fail = () => { throw new Error('AWS runtime configuration refused; check the documented keys and isolation rules.'); };

export function httpsEndpoint(raw) {
  if (typeof raw !== 'string' || raw.trim() !== raw) fail();
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      (url.port && url.port !== '443') || isIP(url.hostname) || !url.hostname.includes('.') ||
      /(?:^|\.)(?:localhost|local|internal|invalid|test|example)$/.test(url.hostname) ||
      /[<>\s]/.test(raw)) fail();
  return url;
}

export function checkedConfig(config, bearer) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) fail();
  if (Object.keys(config).some(key => !allowed.has(key) || typeof config[key] !== 'string')) fail();
  if (required.some(key => !Object.hasOwn(config, key))) fail();
  for (const key of ['AGENTS_DATABASE_URL', 'TRANSFER_DATABASE_URL']) {
    const url = new URL(config[key]);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
        url.port !== '5432' || url.pathname !== `/${DATABASE}` ||
        decodeURIComponent(url.username) !== 'pairfi_terminal_agents' || !url.password ||
        !['', '?schema=public'].includes(url.search) || url.hash) fail();
  }
  if (config.AGENTS_DATABASE_URL !== config.TRANSFER_DATABASE_URL) fail();
  for (const source of ['NATIVE', 'DISCOVERY']) {
    const url = httpsEndpoint(config[`PAIRFI_${source}_API_URL`]);
    if (source === 'NATIVE' && url.pathname !== '/') fail();
    if (!/^[\x21-\x7e]{32,4096}$/.test(config[`PAIRFI_${source}_API_TOKEN`])) fail();
  }
  if (!/^[a-f0-9]{64}$/.test(bearer) || [config.PAIRFI_NATIVE_API_TOKEN, config.PAIRFI_DISCOVERY_API_TOKEN].includes(bearer)) fail();
  if (config.PAIRFI_AGENTS_PREVIEW_HOST !== PREVIEW_HOST || config.AGENTS_POLL_MS !== '30000' || config.NEXT_PUBLIC_CHAIN_ID !== '46630') fail();
  if (Object.hasOwn(config, 'PAIRFI_AGENTS_ALLOWED_HOSTS')) {
    const hosts = config.PAIRFI_AGENTS_ALLOWED_HOSTS.split(',');
    if (!hosts.length || hosts.length > 16 || hosts.some(h => !EXACT_HOST.test(h) || h === 'vercel.app')) fail();
  }
  if (Object.hasOwn(config, 'PAIRFI_DYOR_CACHE_TTL_MS') && (!/^\d{1,6}$/.test(config.PAIRFI_DYOR_CACHE_TTL_MS) || Number(config.PAIRFI_DYOR_CACHE_TTL_MS) > 300000)) fail();
  if (Object.hasOwn(config, 'PAIRFI_AGENTS_DYOR_MAX_INFLIGHT') && (!/^\d{1,2}$/.test(config.PAIRFI_AGENTS_DYOR_MAX_INFLIGHT) || Number(config.PAIRFI_AGENTS_DYOR_MAX_INFLIGHT) < 1 || Number(config.PAIRFI_AGENTS_DYOR_MAX_INFLIGHT) > 32)) fail();
  const rpc = httpsEndpoint(config.NEXT_PUBLIC_RPC_URL);
  if (rpc.pathname !== '/') fail();
  return { ...config, PAIRFI_AGENTS_API_TOKEN: bearer, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '4194' };
}

export function credentialConfig(directory = process.env.CREDENTIALS_DIRECTORY) {
  if (!directory) fail();
  return checkedConfig(JSON.parse(readFileSync(`${directory}/runtime.json`, 'utf8')),
    readFileSync(`${directory}/api-bearer`, 'utf8').trim());
}

export function applyConfig(config) {
  // Drop inherited database, signer, loopback, external-provider and auth settings.
  // Keep only the process essentials needed by Node/systemd.
  for (const key of Object.keys(process.env)) {
    if (!['PATH', 'LANG', 'TZ', 'CREDENTIALS_DIRECTORY', 'INVOCATION_ID', 'JOURNAL_STREAM', 'HOME', 'TMPDIR'].includes(key)) delete process.env[key];
  }
  Object.assign(process.env, config);
  // The canonical committed deployment supplies contract addresses in standalone Node,
  // where Next.js's addressesFromDeployment hook does not run.
  const deployment = JSON.parse(readFileSync(new URL('./contracts/deployments/46630.json', import.meta.url), 'utf8'));
  if (deployment.chainId !== 46630) fail();
  for (const [field, key] of Object.entries({ factory: 'FACTORY', assetRegistry: 'ASSET_REGISTRY',
    pairRegistry: 'PAIR_REGISTRY', tokenFactory: 'TOKEN_FACTORY', oracleAdapter: 'ORACLE_ADAPTER', accessManager: 'ACCESS_MANAGER' })) {
    if (!/^0x[a-fA-F0-9]{40}$/.test(deployment[field]) || /^0x0{40}$/.test(deployment[field])) fail();
    process.env[`NEXT_PUBLIC_${key}_ADDRESS`] = deployment[field];
  }
}
