import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

// Render the real pages against deterministic wallet/API/RPC states. No network or signing.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('tsx'))('esbuild');
const mocks = {
  'creator-test-state': `export const state = { account: {}, query: {}, reads: {}, buttons: [], contracts: [], calls: [], refreshes: 0, balanceRefreshes: 0, busy: false };`,
  '@/hooks/use-transaction-wallet': `import { state } from 'creator-test-state'; export const useTransactionWallet = () => state.account;`,
  'wagmi': `import { state } from 'creator-test-state'; export const useAccount = () => state.account; export const useReadContracts = (options) => { state.contracts = options.contracts; return { ...state.reads, refetch: async () => { state.balanceRefreshes++; } }; };`,
  '@/hooks/use-api': `import { state } from 'creator-test-state'; export const useCreator = () => ({ ...state.query, refetch: async () => { state.refreshes++; } }); export const usePortfolio = () => ({ isError: true }); export const useToken = () => ({ data: state.tokenData });`,
  '@/hooks/use-transaction': `import { state } from 'creator-test-state'; export const useTransaction = () => ({ busy: state.busy, state: { stage: 'idle' }, reset() {}, async run(steps, confirmed) { state.calls.push(steps); await confirmed(); } });`,
  // Chain ID literals copied verbatim from lib/chain/config.ts:8-9 (the real module reads env and calls viem defineChain).
  '@/lib/chain/config': `export const ROBINHOOD_CHAIN_ID = 4663; export const ROBINHOOD_TESTNET_CHAIN_ID = 46630; export const activeChain = { id: 46630 };`,
  // Inert stand-in for the "use server" module (pattern from validate-ask-trader-ui.ts:56-57). Only createAgentAction is
  // reached (tokens page -> market-command -> market-experience -> market-watch-panel); it never creates an Agent.
  '@/lib/agents/definitions/actions': `export async function createAgentAction(_input) { return { ok: false, error: 'Creator UX fixture: no Agent created.' }; }`,
  // Only importer is components/secondary-pair-handoff.tsx:5. Empty params => no proposalId => real AddPairPanel branch (line 71-72).
  'next/navigation': 'export function useSearchParams() { return new URLSearchParams(); }',
  '@/components/explorer-link': `export function ExplorerLink({ value, kind, chainId }) { return <a data-kind={kind} data-chain={chainId} href={'/explorer/' + value}>{value}</a>; }`,
  '@/components/market-table': `export const MarketTable = () => null;`,
  '@/components/add-pair-panel': `export const AddPairPanel = () => <div>Secondary pair controls</div>;`,
  '@/components/token-socials': `export const TokenSocialLinks = () => null;`,
  '@/components/discovery/venue-badge': `export const VenueBadge = () => null;`,
  '@/lib/indexer/token-lookup': `export const INDEXING_WAIT_MESSAGE = 'Indexing';`,
  '@/components/token-avatar': `export const TokenAvatar = () => null;`,
  '@/components/transaction-status': `export const TransactionStatus = () => null;`,
  '@/components/wallet-button': `export const WalletButton = () => <button>Connect Wallet</button>;`,
  '@/components/ui/skeleton': `export const Skeleton = () => <span>Loading</span>;`,
  '@/components/ui/button': `import { state } from 'creator-test-state'; export function Button({ children, onClick, disabled, asChild }) { if (asChild) return children; state.buttons.push({ children, onClick, disabled }); return <button disabled={disabled}>{children}</button>; }`,
  'next/link': `export default function Link({ children, ...props }) { return <a {...props}>{children}</a>; }`,
};
await mkdir(path.resolve('.local/v1'), { recursive: true });
const dir = await mkdtemp(path.resolve('.local/v1/creator-test-'));
try {
  const outfile = path.join(dir, 'run.mjs');
  await build({
    stdin: { contents: `
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import CreatorPage from './app/(public)/creator/page';
import PortfolioPage from './app/(public)/portfolio/page';
import TokenPage from './app/(public)/tokens/[address]/page';
import { CreatorAccess } from './components/creator-access';
import { state } from 'creator-test-state';
const wallet = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const other = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const token = '0x1111111111111111111111111111111111111111';
const curve = '0x2222222222222222222222222222222222222222';
const pool = '0x3333333333333333333333333333333333333333';
const pair = { pairId: 'pair-1', quote: 'USDG', quoteDecimals: 6, status: 'GRADUATED', isPrimary: true, bondingCurve: curve };
const data = { wallet, tokens: [{ address: token, symbol: 'TEST', name: 'Test', markets: [pair] }], markets: [{ ...pair, graduationKind: 'V2', ammPool: pool }] };
function reset(query = { data }) { Object.assign(state, { account: { address: wallet, isConnected: true }, query, reads: { data: [{ status: 'success', result: 1234567n }] }, buttons: [], contracts: [], calls: [], refreshes: 0, balanceRefreshes: 0, busy: false }); }
function render(Page) { state.buttons = []; return renderToStaticMarkup(React.createElement(Page)); }
function access() { return renderToStaticMarkup(<CreatorAccess wallet={state.account.address} />); }
const noManagement = (html) => { assert.doesNotMatch(html, /Claim creator fees|Creator fee balance|Manage secondary pairs/); };
reset(); state.account = { isConnected: false }; noManagement(render(CreatorPage)); assert.match(render(CreatorPage), /Connect Wallet/); assert.doesNotMatch(render(PortfolioPage), /Creator tools/);
reset({ isLoading: true }); assert.match(access(), /Checking creator tools/); noManagement(render(CreatorPage));
reset({ isError: true }); assert.match(access(), /temporarily unavailable/); assert.match(access(), /Creator Dashboard/); assert.match(render(CreatorPage), /temporarily unavailable/); assert.doesNotMatch(render(CreatorPage), /No launched tokens/);
reset({ data: { ...data, tokens: [] } }); assert.equal(access(), ''); noManagement(render(CreatorPage));
reset({ data: { ...data, wallet: other } }); assert.equal(access(), ''); noManagement(render(CreatorPage));
reset({ isLoading: true }); assert.match(render(CreatorPage), /Loading creator tools/); assert.doesNotMatch(render(CreatorPage), /No launched tokens/);
reset({ data: { ...data, tokens: [] } }); assert.match(render(CreatorPage), /No launched tokens/);
reset(); assert.match(access(), /My Launches/); assert.match(access(), /Creator Dashboard/);
state.account.address = wallet.toUpperCase(); assert.match(access(), /My Launches/);
state.account.address = other; assert.equal(access(), ''); noManagement(render(CreatorPage));
reset(); let html = render(CreatorPage);
for (const content of ['My Launches', 'Creator fee balance', 'Primary pair', 'Graduated · V2', 'Manage secondary pairs', token, curve, pool, wallet, '1.234567 USDG']) assert(html.includes(content), content);
assert.match(html, /data-chain="46630"/); assert(state.contracts.every(c => c.chainId === 46630));
assert.match(render(PortfolioPage), /Creator tools/); // Still reachable if position/P&L request fails.
render(CreatorPage); const claim = state.buttons.find(b => b.children === 'Claim creator fees'); assert.equal(claim.disabled, false);
await claim.onClick(); assert.equal(state.calls.length, 1); assert.equal(state.calls[0][0].functionName, 'claimCreatorFees'); assert.equal(state.calls[0][0].address, curve); assert.equal(state.refreshes, 1); assert.equal(state.balanceRefreshes, 1);
reset(); state.reads = { data: [{ status: 'success', result: 0n }] }; assert.match(render(CreatorPage), /0 USDG/); assert(state.buttons.find(b => b.children === 'Claim creator fees').disabled);
reset(); state.reads = { data: [{ status: 'failure', error: new Error('RPC') }] }; assert.match(render(CreatorPage), /Balance unavailable/); assert(state.buttons.find(b => b.children === 'Claim creator fees').disabled);
reset(); state.busy = true; render(CreatorPage); assert(state.buttons.find(b => b.children === 'Claim creator fees').disabled);
reset(); state.query.data = { ...data, tokens: [{ ...data.tokens[0], markets: [{ ...pair, status: 'ACTIVE_CURVE' }] }], markets: [{ ...pair, status: 'ACTIVE_CURVE', graduationKind: 'NONE', graduationProgress: 0.42 }] };
html = render(CreatorPage); assert.doesNotMatch(html, /Manage secondary pairs/); assert.match(html, /Graduation progress: 42.0%/);
reset(); state.query.data = { ...data, markets: [{ ...pair, graduationKind: 'V4', ammPool: null, v4: { poolId: '0x' + 'ab'.repeat(32) } }] }; html = render(CreatorPage); assert.match(html, /Graduated · V4/); assert.match(html, /V4 Pool ID/); assert.doesNotMatch(html, /Pool contract/);
reset(); state.tokenData = { token: { address: token, creator: wallet, symbol: 'TEST', name: 'Test', createdAt: '2026-09-25T00:00:00Z' }, markets: [], stats: { markets: 0, volume24hUsd: 0, liquidityUsd: 0 }, pairFiNative: true };
const params = { status: 'fulfilled', value: { address: token }, then() {} };
const tokenHtml = () => renderToStaticMarkup(<TokenPage params={params} />);
assert.match(tokenHtml(), /Creator dashboard/); assert.match(tokenHtml(), /Secondary pair controls/);
state.account.address = other; assert.doesNotMatch(tokenHtml(), /Creator dashboard|Secondary pair controls/);
state.account = { isConnected: false }; assert.doesNotMatch(tokenHtml(), /Creator dashboard|Secondary pair controls/);
state.account = { isConnected: true, address: wallet }; state.tokenData.pairFiNative = false; assert.doesNotMatch(tokenHtml(), /Creator dashboard|Secondary pair controls/);
console.log('Creator UX: disconnected, empty, error, wallet switch, ownership, fee decimals, claims/refetch, busy, graduation and contract links PASS');
`, resolveDir: process.cwd(), loader: 'tsx' },
    outfile, bundle: true, platform: 'node', format: 'esm', packages: 'external', jsx: 'automatic',
    plugins: [{ name: 'creator-test-boundaries', setup(b) {
      b.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: process.cwd() }));
    } }],
  });
  await import(pathToFileURL(outfile).href);
} finally {
  await rm(dir, { recursive: true, force: true });
}
