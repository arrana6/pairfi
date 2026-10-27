import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ts from 'typescript';
import { ExplorerLink } from '@/components/explorer-link';
import { IDENTITY_LABELS, FRONTEND_STATE_FIXTURES, isV2Graduated, isV4Graduated, tradingVenue } from '@/lib/product/graduation';
import { activeChain } from '@/lib/chain/config';

// Render the actual page's identity panels with real ExplorerLink. Extraction avoids
// wallet/market polling in unrelated panels; no duplicate implementation of identity JSX.
const source = readFileSync('app/(public)/pairs/[pairId]/page.tsx', 'utf8');
const extract = (start: string, end: string) => {
  const a = source.indexOf(`function ${start}(`), b = source.indexOf(`function ${end}(`, a);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
};
const code = ts.transpileModule(
  extract('Row', 'AnalyticsPanel') +
  extract('OverviewPanel', 'QuoteAssetHealth') +
  extract('AboutPanel', 'CreatorPanel') +
  extract('CreatorPanel', 'ContractsPanel') +
  extract('ContractsPanel', 'CreatorFees'),
  { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } },
).outputText;
const deps = { React, ExplorerLink, IDENTITY_LABELS, isV2Graduated, isV4Graduated, tradingVenue, activeChain,
  TokenProjectCard: () => null, ClientTime: () => null,
  Link: ({ href, children, className }: { href?: string; children?: React.ReactNode; className?: string }) =>
    React.createElement('a', { href, className }, children) };
const [AboutPanel, ContractsPanel, OverviewPanel, CreatorPanel] = new Function(...Object.keys(deps), `${code}; return [AboutPanel, ContractsPanel, OverviewPanel, CreatorPanel];`)(...Object.values(deps)) as ComponentType<{ m: unknown }>[];
const panels = [AboutPanel, ContractsPanel];
const addr = (n: string) => `0x${n.repeat(40)}`;
const base = { base: { address: addr('a'), symbol: 'TOKEN' }, quote: { address: addr('b'), symbol: 'QUOTE' }, creator: addr('c'), bondingCurve: addr('d'), pairId: `0x${'ef'.repeat(32)}`, createdAt: '2026-10-18T00:00:00Z', isPrimary: true };
const queryClient = new QueryClient();
queryClient.setQueryData(['config'], { dataMode: 'live', liveExplorer: 'https://fixture.invalid' });
for (const [state, fixture] of Object.entries({ curve: FRONTEND_STATE_FIXTURES.ACTIVE_CURVE, v2: FRONTEND_STATE_FIXTURES.V2_GRADUATED, v4: FRONTEND_STATE_FIXTURES.V4_GRADUATED })) {
  for (const Panel of panels) {
    const m = { ...base, ...fixture };
    const html = renderToStaticMarkup(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(Panel, { m })));
    for (const [kind, value] of [['token', base.base.address], ['address', base.creator], ['address', base.bondingCurve]]) assert.ok(html.includes(`href="https://fixture.invalid/${kind}/${value}"`), `${state}: ${value}`);
    assert.ok(html.includes(base.pairId));
    assert.ok(!html.includes(`href="https://fixture.invalid/address/${base.pairId}`), 'pair bytes32 is copy-only');
    assert.equal(html.includes(IDENTITY_LABELS.v2Pool), state === 'v2');
    assert.equal(html.includes(IDENTITY_LABELS.v4PoolId), state === 'v4');
    if (state === 'v2') assert.ok(html.includes(`href="https://fixture.invalid/address/${FRONTEND_STATE_FIXTURES.V2_GRADUATED.ammPool}"`));
    if (state === 'v4') {
      const v4 = FRONTEND_STATE_FIXTURES.V4_GRADUATED.v4;
      assert.ok(html.includes(v4.poolId));
      assert.ok(!html.includes(`href="https://fixture.invalid/address/${v4.poolId}`), 'V4 pool ID is copy-only');
      if (Panel === panels[0]) {
        for (const address of [v4.locker, v4.hook]) assert.ok(html.includes(`href="https://fixture.invalid/address/${address}"`));
      }
    }
    if (Panel === panels[0]) assert.ok(html.includes(`href="https://fixture.invalid/token/${base.quote.address}"`));
    const noCurve = renderToStaticMarkup(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(Panel, { m: { ...m, bondingCurve: addr('0') } })));
    assert.ok(!noCurve.includes(IDENTITY_LABELS.curve));
  }
  const overview = { ...base, ...fixture };
  const overviewHtml = renderToStaticMarkup(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(OverviewPanel, { m: overview })));
  for (const [kind, value] of [['token', base.base.address], ['address', base.creator], ['address', base.bondingCurve]]) {
    assert.ok(overviewHtml.includes(`href="https://fixture.invalid/${kind}/${value}"`), `overview ${state}: ${value}`);
  }
  assert.ok(!overviewHtml.includes(`href="https://fixture.invalid/address/${base.pairId}`), 'overview pair bytes32 is copy-only');
  const overviewNoCurve = renderToStaticMarkup(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(OverviewPanel, { m: { ...overview, bondingCurve: addr('0') } })));
  assert.ok(!overviewNoCurve.includes(IDENTITY_LABELS.curve), `overview ${state}: zero curve`);
  const creatorHtml = renderToStaticMarkup(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(CreatorPanel, { m: overview })));
  assert.ok(creatorHtml.includes(`href="https://fixture.invalid/address/${base.creator}"`), `creator ${state}: ${base.creator}`);
  assert.ok(!creatorHtml.includes(`href="https://fixture.invalid/address/${base.pairId}`), 'creator pair bytes32 is copy-only');
}
queryClient.clear();
console.log('pair identity: PASS (actual About/Contracts/Overview/Creator panels, curve/V2/V4, distinct identities and explorer URLs)');
