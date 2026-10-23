/* eslint-disable @next/next/no-location-assign-relative-destination -- This fixture replaces the Next router with local document navigation. */
/* eslint-disable @typescript-eslint/no-explicit-any -- SDK and API boundary fixtures intentionally include partial and invalid responses. */
import React, { useState, useSyncExternalStore } from 'react';
import { A, B, ADMIN, CONTRACT, HASH, asset, portfolio, creator, market, PAIR, BASE, QUOTE } from './fixtures';
import { resolveAdminPortalGate } from '@/lib/admin/portal-gate';
let state: any = { connected: false, address: A, chainId: 46630, rejectSwitch: false, preview: true, error: false, admin: false, adminWallet: ADMIN };
const listeners = new Set<() => void>();
export function patch(p: any) { state = { ...state, ...p }; listeners.forEach(f => f()); }
export function useFixture() { return useSyncExternalStore(f => { listeners.add(f); return () => listeners.delete(f); }, () => state); }
export const audit: any = { fakeWrites: 0, signatures: 0, switches: [], actions: [], reads: [], requests: [] };
Object.assign(window, { __fixture: { patch, audit, getState: () => state } });
export function useAccount() { const s = useFixture(); return { address: s.connected ? s.address : undefined, chainId: s.chainId, isConnected: s.connected, status: s.connected ? 'connected' : 'disconnected' }; }
export const fakeWallet = { writeContract: async () => { audit.fakeWrites++; return HASH; }, sendTransaction: async () => { throw Error('Raw send disabled'); }, signMessage: async () => { audit.signatures++; return 'synthetic-signature'; } };
export const fakePublic = { simulateContract: async (x: any) => ({ request: x }), waitForTransactionReceipt: async () => ({ status: 'success', transactionHash: HASH }), getChainId: async () => 46630 };
export function useWalletClient() { useFixture(); return { data: fakeWallet }; }
export function usePublicClient() { return fakePublic; }
export function useConfig() { return {}; }
export async function switchChain(_: any, { chainId }: any) { audit.switches.push(chainId); if (state.rejectSwitch)
    throw Object.assign(Error('User rejected the request.'), { code: 4001 }); patch({ chainId }); return { id: chainId }; }
export function useSwitchChain() { useFixture(); const [error, setError] = useState<any>(null); return { isPending: false, error, switchChainAsync: (args: any) => switchChain({}, args), switchChain: (args: any) => switchChain({}, args).catch(setError) }; }
export async function prepareWallet() { return fakeWallet; }
export function useConnect() { return { connectors: [], connect: () => patch({ connected: true }), isPending: false }; }
export const devWalletEnabled = false;
export const ConnectButton: any = { Custom: ({ children }: any) => { const s = useFixture(); return children({ mounted: true, account: s.connected ? { address: s.address } : undefined, chain: s.connected ? { id: s.chainId, unsupported: s.chainId !== 46630 } : undefined, openAccountModal: () => patch({ connected: false }), openChainModal: () => switchChain({}, { chainId: 46630 }).catch(() => { }), openConnectModal: () => patch({ connected: true }) }); } };
export const activeChain: any = { id: 46630, name: 'Robinhood Chain Testnet', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:43991/rpc'] } } };
export const isTestnet = true;
export const isLocal = false;
export const addresses: any = new Proxy({}, { get: () => CONTRACT });
export const ZERO_ADDRESS = '0x' + '0'.repeat(40);
export const isProtocolConfigured = true;
export const protocolNotReadyReason = () => null;
const values: any = { decimals: 18, minSecondarySeedAmount: 10n ** 18n, secondaryMinSeedBps: 100n, secondaryMinGraduationUsd: 100n * 10n ** 18n, quoteSecondaryActivationFee: 1n * 10n ** 18n, previewCurveForSupply: [100n * 10n ** 18n, 10n ** 18n, 10n ** 18n], previewCurve: [100n * 10n ** 18n, 10n ** 18n, 10n ** 18n], launchConfig: [1000000n * 10n ** 18n, 1000n * 10n ** 18n], launchFee: 0n, getTradingFee: [100n, 50n, 50n], creatorFeesAccrued: 5n * 10n ** 18n, quoteBuy: [10n ** 18n, 10n ** 18n, 0n], quoteSell: [10n ** 18n, 0n], currentPrice: 10n ** 18n };
export function useReadContract(args: any) { const s = useFixture(); audit.reads.push(args.functionName); return { data: (s.missingReads || s.missingFunction === args.functionName) ? undefined : values[args.functionName], isError: !!s.missingReads, isFetching: !!s.fetchingReads, isLoading: false, refetch: async () => ({}) }; }
export function useReadContracts({ contracts }: any) { return { data: contracts.map((c: any) => ({ status: 'success', result: values[c.functionName] })), isError: false, refetch: async () => ({}) }; }
export function useTokenBalance() { return { data: 1000n * 10n ** 18n, refetch: async () => ({}) }; }
export const useAllowance = useTokenBalance;
export function usePermit2Allowance() { return { data: [0n, 0, 0], refetch: async () => ({}) }; }
export function useV4ExactInputQuote() { return { data: undefined }; }
const wrap = (data: any, error = false) => ({ data: state.loading || error ? undefined : data, isLoading: !!state.loading, isFetching: !!state.loading, isError: error, refetch: async () => patch({ error: false }), retry: () => patch({ error: false }), view: (() => { const d = state.loading || error ? undefined : data; const empty = !!d && Array.isArray(d.markets) && d.markets.length === 0; const st = state.loading ? 'LOADING' : error ? 'UPSTREAM_UNAVAILABLE' : empty ? 'SUCCESS_EMPTY' : 'SUCCESS_DATA'; return { state: st, data: d, empty, issues: [], source: 'fixture', scope: 'fixture', asOf: null, receivedAt: 0, refreshing: false, retryable: !!error, retryAt: 0, retryReady: true }; })() });
export function useApiConfig() { const s = useFixture(); return wrap({ chain: { id: 46630, name: activeChain.name }, protocolConfigured: true, previewLockTrading: s.preview, dataMode: 'demo', testAssets: [], v4TradingEnabled: false, protocol: { tradingPaused: false, launchesPaused: false, secondaryPairActivationFeeUsd: '1' } }); }
export function usePortfolio() { const s = useFixture(); return wrap(s.address === A && !s.empty ? portfolio : { ...portfolio, wallet: B, positions: [], created: [], trades: [] }, s.error); }
export function useCreator(wallet: string) { const s = useFixture(); return wrap(wallet === A ? creator : { wallet, tokens: [], markets: [] }, s.error); }
export function useAssets() { return wrap({ assets: [asset] }); }
export function useSearch() { return wrap({ markets: [], tokens: [], assets: [] }); }
export class ApiError extends Error {
}
;
export async function api(url: string) { return url.includes('metadata') ? { similar: [], metadataURI: 'local-fixture:synthetic-metadata' } : {}; }
export function useAdminSession() { const s = useFixture(); const [loginError, setError] = useState(''); const me = s.admin ? { wallet: s.adminWallet, roles: ['SUPER_ADMIN'], onChainRoles: { DEFAULT_ADMIN_ROLE: true }, label: 'Synthetic Admin' } : undefined; const portalGate = resolveAdminPortalGate({ sessionLoading: false, walletReady: true, sessionAuthenticated: s.admin, sessionWallet: me?.wallet, connectedWallet: s.connected ? s.address : undefined, connectedChainId: s.chainId, expectedChainId: 46630 }); return { me, loading: false, portalGate, portalUnlocked: portalGate === 'AUTHENTICATED_AND_MATCHED', walletReady: s.connected, walletClientLoading: false, connectedAddress: s.connected ? s.address : null, loginError, signIn: { isPending: false, mutate: () => setError('This wallet is not authorized as an admin.') }, signOut: { isPending: false, mutate: () => patch({ admin: false }) } }; }
export function usePathname() { useFixture(); return location.pathname; }
export function useSearchParams() { return new URLSearchParams(location.search); }
export function useRouter() { return { push: (url: string) => location.assign(url), replace: (url: string) => location.replace(url), refresh: () => patch({}) }; }
export function redirect(url: string) { location.assign(url); }
export function notFound() { throw Error('Not found'); }
export const Link = React.forwardRef<HTMLAnchorElement, any>(function Link({ href, children, ...rest }, ref) { return <a ref={ref} href={typeof href === 'string' ? href : href.pathname} {...rest}>{children}</a>; });
export async function callAgent(action: string, id?: string, draft?: any) { const r = await fetch('/api/fixture/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, id, draft, session: state.address === A ? 'user-a' : 'user-b' }) }); return r.json(); }
async function action(id: string, name: string) { audit.actions.push({ id, name }); const result = await callAgent(name, id); if (result.ok)
    patch({ agentEnabled: result.agent.enabled }); return result; }
export const pauseAgentAction = (id: string) => action(id, 'pause'), resumeAgentAction = (id: string) => action(id, 'resume'), requestAgentRunAction = (id: string) => action(id, 'run');
export async function createAgentAction(draft: any) { const result = await callAgent('create', undefined, draft); if (!result.ok)
    return result; sessionStorage.setItem('fixtureCreatedAgent', JSON.stringify(result.agent)); location.assign('/agents/my/' + result.agent.id); }
export async function updateAgentAction(id: string, draft: any) { const result = await callAgent('update', id, draft); if (!result.ok)
    return result; sessionStorage.setItem('fixtureCreatedAgent', JSON.stringify(result.agent)); location.assign('/agents/my/' + id); }
export const ROBINHOOD_CHAIN_ID = 4663, ROBINHOOD_TESTNET_CHAIN_ID = 46630, LOCAL_CHAIN_ID = 31337;
export const explorerUrl = (kind: string, value: string) => 'http://127.0.0.1:43991/explorer/' + kind + '/' + value;
const nativeRow = { id: PAIR, pair: 'SYN/USDG', native: true, source: 'pairfi', href: '/pairs/' + PAIR, priceUsd: '1', priceQuote: '1', quote: { symbol: 'USDG' }, change24hPct: '2', liquidityUsd: '1000', volume24hUsd: '100', trades: 2, statusLabel: 'Bonding curve', classification: 'pairfi-native', venueId: 'pairfi-native', venueLabel: 'PairFi', chainId: 46630 };
const externalRow = { ...nativeRow, id: 'external', native: false, source: 'discovery', chainId: 4663, chainLabel: 'Robinhood Chain', classification: 'uniswap-v4', venueId: 'uniswap-v4', venueLabel: 'Uniswap V4', href: '/discovery/markets/4663/uniswap-v4/' + PAIR };
export function useHomeMarkets() { const s = useFixture(); return wrap({ markets: s.empty ? [] : [nativeRow], count: 1, nextOffset: null }, s.error); }
export function useTerminalMarkets() { const s = useFixture(); return wrap({ markets: s.empty ? [] : [nativeRow, externalRow], count: 2, nextOffset: null }, s.error); }
export function useMarket() { const s = useFixture(); return wrap({ market, health:{score:80,components:[]}, sinceLaunch:{tokenReturn:2,quoteReturn:0,relativeReturn:2}, meta:{chainId:46630} }, s.error); }
export function useTrades() { return wrap({ trades: [] }); }
export function useHolders() { return wrap({ holders: [] }); }
export function useChart() { return wrap({ points: [], candles: [], tradeCandles: [] }); }
export function usePairPosition() { return wrap(undefined); }
export function useDiscoveryCandles() { return wrap({ candles: [] }); }
export function useDiscoveryMarket() { const s = useFixture(); return wrap({ market: { ...market, chainId: 4663, venueId: 'uniswap-v4', venueName: 'Uniswap V4', poolId: PAIR, poolManager: CONTRACT, currency0: BASE, currency1: QUOTE, feeTier: 3000, tickSpacing: 60, metricsCoverage: 'incomplete', base: { ...market.base, decimals: 18 } }, swaps: [], relatedMarkets: [] }, s.error); }
export const useDiscoveryMarketPassport = () => wrap(undefined);
export const usePairGraph = () => wrap(undefined);
