/* eslint-disable @typescript-eslint/no-explicit-any -- SDK and API boundary fixtures intentionally include partial and invalid responses. */
import MarketsPage from "@/app/(public)/markets/page";
import PairPage from "@/app/(public)/pairs/[pairId]/page";
import DiscoveryPage from "@/app/(public)/discovery/markets/[chainId]/[venueId]/[poolId]/page";
import { TerminalBoard } from "@/components/terminal/terminal-board";
import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import PublicLayout from '@/app/(public)/layout';
import Portfolio from '@/app/(public)/portfolio/page';
import Creator from '@/app/(public)/creator/page';
import { LaunchWizard } from '@/components/launch-wizard';
import { AddPairPanel } from '@/components/add-pair-panel';
import { PairBuilderPanel } from '@/components/agents/live/pair-builder-panel';
import { AgentsDirectory } from '@/components/agents/agents-directory';
import { UserAgentDetail } from '@/components/agents/definitions/user-agent-detail';
import { ConnectedAgentControls } from '@/components/agents/definitions/connected-agent-controls';
import { NotificationsInbox } from '@/components/terminal/notifications-inbox';
import { AdminShell } from '@/components/admin/admin-shell';
import { WalletSessionContext } from '@/components/wallet/session';
import { useFixture, patch, createAgentAction, updateAgentAction } from './boundaries';
import { CreateAgentFlow } from '@/components/agents/definitions/create-agent-flow';
import { A, B, BASE, QUOTE, detail, notifications } from './fixtures';
const pairParams = Promise.resolve({ pairId: "0x" + "b".repeat(64) });
const discoveryParams = Promise.resolve({ chainId: "4663", venueId: "uniswap-v4", poolId: "0x" + "b".repeat(64) });
function App() {
    const s = useFixture();
    const path = location.pathname;
    const session: any = { ready: true, authenticated: s.connected, busy: false, error: null, wallets: [{ address: A, embedded: false }, { address: B, embedded: false }], selectedAddress: s.connected ? s.address : null, login: () => patch({ connected: true }), connect: () => patch({ connected: true }), select: async (address: string) => patch({ address }), logout: async () => patch({ connected: false }), security: async () => { }, fallback: () => { } };
    const saved = JSON.parse(sessionStorage.getItem('fixtureCreatedAgent') || 'null');
    const record = path.includes('browser-agent-') && saved ? saved : detail;
    const card = { ...record, enabled: s.agentEnabled ?? record.enabled };
    let content: React.ReactNode;
    if (path === '/')
        content = <TerminalBoard />;
    else if (path === '/markets')
        content = <MarketsPage />;
    else if (path.startsWith('/discovery/markets/'))
        content = <DiscoveryPage params={discoveryParams}/>;
    else if (path === '/portfolio')
        content = <Portfolio />;
    else if (path === '/creator')
        content = <Creator />;
    else if (path === '/launch')
        content = <LaunchWizard />;
    else if (path === '/agents/create')
        content = <CreateAgentFlow submit={createAgentAction}/>;
    else if (path.endsWith('/edit'))
        content = <CreateAgentFlow mode="edit" initialStep={2} initial={{ templateId: card.templateId, name: card.name, instructions: card.instructions, strategy: card.strategyConfig, schedulePreset: card.schedulePreset, enabled: card.enabled }} submit={draft => updateAgentAction(card.id, draft)}/>;
    else if (path === '/agents')
        content = <AgentsDirectory mine={s.connected ? [card] : []} renderControls={a => <ConnectedAgentControls id={a.id} enabled={a.enabled}/>}/>;
    else if (path === '/agents/notifications')
        content = <NotificationsInbox items={s.connected ? notifications : []}/>;
    else if (path.startsWith('/agents/my/'))
        content = <UserAgentDetail detail={card} controls={<ConnectedAgentControls id={card.id} enabled={card.enabled}/>}/>;
    else if (path === '/agents/pair-builder')
        content = <PairBuilderPanel />;
    else if (path.startsWith('/tokens/'))
        content = <AddPairPanel tokenAddress={BASE} tokenSymbol="SYN" existingQuotes={[]} primaryGraduated={!s.ungraduated} initialQuote={QUOTE}/>;
    else if (path.startsWith('/pairs/'))
        content = <PairPage params={pairParams}/>;
    else
        content = <Portfolio />;
    return <WalletSessionContext.Provider value={session}>{path.startsWith('/admin') ? <AdminShell><h1 data-admin-secret>Authorized synthetic admin controls</h1></AdminShell> : <PublicLayout><Suspense fallback={<p>Loading fixture…</p>}>{content}</Suspense></PublicLayout>}</WalletSessionContext.Provider>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TooltipProvider><App /></TooltipProvider></QueryClientProvider>);
