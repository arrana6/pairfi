import assert from 'node:assert/strict';
import { fixtureAction } from '../../.local/mobile-auth-acceptance/auth.mjs';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, extname } from 'node:path';
const req = createRequire(import.meta.url), { chromium } = req(process.env.PAIRFI_PLAYWRIGHT_PATH || 'playwright');
const root = resolve(import.meta.dirname, '../../.local/mobile-auth-acceptance'), out = resolve(root, 'evidence'), origin = 'http://127.0.0.1:43991';
const server = createServer(async (request, response) => { if (request.url === '/api/fixture/agents') {
    let data = '';
    for await (const chunk of request)
        data += chunk;
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(await fixtureAction(JSON.parse(data))));
    return;
} let pathname = new URL(request.url, origin).pathname; let file = resolve(root, 'public', '.' + pathname); if (pathname.startsWith('/_next/static/media/'))
    file = resolve(root, 'public/media', pathname.split('/').at(-1)); if (!existsSync(file) || !extname(file))
    file = resolve(root, 'public/index.html'); response.setHeader('Content-Type', ({ '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.html': 'text/html' })[extname(file)] || 'application/octet-stream'); response.end(readFileSync(file)); });
await new Promise(r => server.listen(43991, '127.0.0.1', r));
let browser;
const selected = process.env.ACCEPTANCE_TESTS?.split(',');
let results = selected && existsSync(resolve(out, 'browser-results.json')) ? JSON.parse(readFileSync(resolve(out, 'browser-results.json'), 'utf8')).results : [];
const requests = [], errors = [];
try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-component-update', '--no-first-run', '--disable-sync', '--disable-default-apps', '--disable-domain-reliability'] });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', async (route) => { const u = new URL(route.request().url()); if (u.origin !== origin) {
        requests.push({ url: u.href, blocked: true });
        return route.abort();
    } if (u.pathname.startsWith('/api/fixture/'))
        return route.continue(); if (u.pathname.startsWith('/api/')) {
        requests.push({ url: u.pathname, method: route.request().method(), body: route.request().postData() });
        if (u.pathname.includes('suggestions'))
            return route.fulfill({ json: { available: true, suggestions: [] } });
        if (u.pathname.includes('notifications'))
            return route.fulfill({ json: { ok: true } });
        if (u.pathname.includes('pair-builder')) {
            const body = route.request().postDataJSON();
            const valid = /^0x[a-f0-9]{40}$/i.test(body?.baseToken || '') && /^0x[a-f0-9]{40}$/i.test(body?.quoteAsset || '');
            return route.fulfill({ status: valid ? 200 : 400, json: valid ? { id: 'proposal-a', baseToken: body.baseToken, quoteAsset: body.quoteAsset, baseSymbol: 'SYN', quoteSymbol: 'USDG', status: 'READY_TO_CREATE', approvalPolicy: 'HUMAN_REVIEW', report: { checks: [{ id: 'primary', label: 'Primary graduation', state: 'pass', detail: 'Synthetic primary graduated.' }] }, secondaryPairHref: '/tokens/' + body.baseToken + '?quote=' + body.quoteAsset + '#secondary-pairs' } : { error: 'Enter a valid base token and quote asset address.' } });
        }
        return route.fulfill({ status: 503, json: { error: 'Unconfigured local fixture' } });
    } return route.continue(); });
    const page = await context.newPage();
    page.setDefaultTimeout(3500);
    page.on('pageerror', e => errors.push(e.message));
    const go = async (path, state = {}) => { await page.goto(origin + path); await page.evaluate(() => document.fonts.ready); await page.waitForFunction(() => window.__fixture); await page.evaluate(s => window.__fixture.patch(s), state); await page.waitForTimeout(180); };
    const A = '0x' + '1'.repeat(40), B = '0x' + '2'.repeat(40), ADMIN = '0x' + '3'.repeat(40), BASE = '0x' + '4'.repeat(40), QUOTE = '0x' + '5'.repeat(40), PAIR = '0x' + 'b'.repeat(64);
    async function task(name, width, fn) { if (selected && !selected.includes(name))
        return; results = results.filter(r => r.name !== name || r.width !== width); const start = errors.length; try {
        await fn();
        assert.equal(await page.evaluate(() => window.__fixture.audit.fakeWrites), 0, "No transaction may be submitted");
        assert.equal(await page.evaluate(() => window.__fixture.audit.signatures), 0, "No signing prompt allowed");
        assert.equal(errors.length, start, errors.slice(start).join('; '));
        results.push({ name, width, pass: true });
    }
    catch (e) {
        results.push({ name, width, pass: false, error: String(e.message).slice(0, 2500) });
        await page.evaluate(() => window.scrollTo(0, 0)).catch(() => { });
        await page.screenshot({ path: resolve(out, `${width}-${name.replace(/[^a-z0-9]/gi, '-')}-failure.png`), fullPage: true }).catch(() => { });
    } results.at(-1).pageErrors = errors.slice(start); results.at(-1).walletAudit = await page.evaluate(() => window.__fixture?.audit).catch(() => null); writeFileSync(resolve(out, 'browser-results.json'), JSON.stringify({ browser: browser.version(), results, requests, errors }, null, 2)); console.log(`${width} ${name}: ${results.at(-1).pass ? 'PASS' : 'FAIL ' + results.at(-1).error}`); }
    async function layout(name, width) { await page.waitForTimeout(300); const data = await page.evaluate(() => { const all = [...document.querySelectorAll('body *')]; const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; }; return { viewport: innerWidth, document: document.documentElement.scrollWidth, clipped: all.filter(visible).filter(e => { const r = e.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; }).filter(e => !e.closest('[data-state="inactive"]') && !e.closest('table') && !e.closest('[style*="transform"]')).slice(0, 12).map(e => ({ tag: e.tagName, text: e.textContent.slice(0, 100), rect: { x: e.getBoundingClientRect().x, width: e.getBoundingClientRect().width }, class: e.className })), targets: all.filter(e => e.matches('button,a,input,select,summary,[role="button"]') && visible(e)).map(e => { const r = e.getBoundingClientRect(); return { tag: e.tagName, text: (e.innerText || e.getAttribute('aria-label') || '').slice(0, 60), width: r.width, height: r.height }; }), tables: all.filter(e => e.tagName === 'TABLE' && visible(e)).map(e => ({ width: e.scrollWidth, parentWidth: e.parentElement.clientWidth, overflow: getComputedStyle(e.parentElement).overflowX })) }; }); writeFileSync(resolve(out, `${width}-${name}-layout.json`), JSON.stringify(data, null, 2)); assert.ok(data.document <= width + 1, `Viewport overflow ${data.document} > ${width}`); assert.equal(data.clipped.length, 0, `Clipped content: ${JSON.stringify(data.clipped)}`); }
    for (const width of [320, 375, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await task('wallet-disconnected', width, async () => { await go('/portfolio'); await page.getByRole('heading', { name: 'Sign in to your portfolio' }).waitFor(); await page.getByRole('button', { name: 'Sign In', exact: true }).first().click(); await page.getByRole('dialog').waitFor(); await layout('wallet-sign-in', width); await page.getByRole('button', { name: 'Connect existing wallet', exact: true }).click(); await page.getByRole('heading', { name: 'Portfolio', exact: true }).waitFor(); });
        await task('wallet-account-modal', width, async () => { await go('/portfolio', { connected: true }); await page.getByRole('button', { name: /0x1111/ }).first().click(); await page.getByText(A, { exact: true }).waitFor(); await layout('wallet-account', width); const dialog = page.getByRole('dialog'); for (let i = 0; i < 16; i++) {
            await page.keyboard.press('Tab');
            assert.ok(await dialog.evaluate(e => e.contains(document.activeElement)), 'Focus escaped account dialog');
        } await page.getByRole('button', { name: 'Receive / deposit' }).click(); await page.getByText(/Receive at the address above/).waitFor(); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' }); await page.getByRole('button', { name: /0x1111/ }).first().click(); await page.getByRole('button', { name: /Use 0x2222/ }).click(); await page.getByTestId('active-wallet-address').filter({ hasText: B }).waitFor(); await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.keyboard.press('Escape'); await page.getByRole('heading', { name: 'Sign in to your portfolio' }).waitFor(); });
        await task('wrong-chain-and-switch-success', width, async () => { await go('/portfolio', { connected: true, chainId: 1 }); await page.getByRole('button', { name: /0x1111/ }).first().click(); await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).click(); assert.equal(await page.evaluate(() => window.__fixture.getState().chainId), 46630); assert.equal(await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).count(), 0); });
        await task('switch-rejection-wallet', width, async () => { await go('/portfolio', { connected: true, chainId: 1, rejectSwitch: true }); await page.getByRole('button', { name: /0x1111/ }).first().click(); await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).click(); await page.getByRole('alert').filter({ hasText: /reject|cancel/i }).waitFor(); assert.equal(await page.evaluate(() => window.__fixture.getState().chainId), 1); await layout('switch-error', width); });
        await task('portfolio-tabs-and-retry', width, async () => { await go('/portfolio', { connected: true }); for (const tab of ['Holdings', 'Positions', 'My Launches', 'Recent Activity']) {
            await page.getByRole('tab', { name: tab, exact: true }).click();
            await page.getByRole('tabpanel').getByRole('link').filter({ hasText: 'SYN/USDG', visible: true }).first().waitFor();
            await layout('portfolio-' + tab.replaceAll(' ', '-'), width);
        } await page.evaluate(() => window.__fixture.patch({ error: true })); await page.getByRole('alert').filter({ hasText: 'Portfolio is temporarily unavailable' }).getByRole('button', { name: 'Retry', exact: true }).click(); await page.getByRole('tab', { name: 'Holdings', exact: true }).waitFor(); });
        await task('creator-journey', width, async () => { await go('/portfolio', { connected: true }); await page.getByRole('link', { name: 'Creator Dashboard', exact: true }).click(); await page.waitForFunction(() => window.__fixture); await page.evaluate(() => window.__fixture.patch({ connected: true })); await page.getByRole('heading', { name: 'Creator Dashboard' }).waitFor(); await page.getByRole('link', { name: 'Manage secondary pairs' }).waitFor(); await page.getByRole('button', { name: 'Claim creator fees' }).waitFor(); await layout('creator', width); assert.equal(await page.evaluate(() => window.__fixture.audit.fakeWrites), 0); });
        await task('agents-create-save-edit-reload', width, async () => { await go('/agents/create', { connected: true }); await page.getByRole('button', { name: 'Continue', exact: true }).click(); await page.getByText('Choose a template.', { exact: true }).waitFor(); await page.locator('[data-template-option="rwa-scout"]').click(); await page.getByRole('button', { name: 'Continue', exact: true }).click(); await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Acceptance Agent ' + width); await page.getByRole('textbox', { name: 'Instructions', exact: true }).fill('Watch synthetic local markets with healthy liquidity and increasing volume.'); await layout('agent-form', width); for (let i = 0; i < 3; i++)
            await page.getByRole('button', { name: 'Continue', exact: true }).click(); await page.getByRole('button', { name: 'Create Agent', exact: true }).click(); await page.getByRole('heading', { name: 'Acceptance Agent ' + width, exact: true }).waitFor(); const id = new URL(page.url()).pathname.split('/').at(-1); const saved = await page.evaluate(async (id) => { const r = await fetch('/api/fixture/agents', { method: 'POST', body: JSON.stringify({ action: 'read', id, session: 'user-a' }) }); return r.json(); }, id); assert.equal(saved.agent.name, 'Acceptance Agent ' + width); await go('/agents/my/' + id + '/edit', { connected: true }); await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Edited Agent ' + width); for (let i = 0; i < 3; i++)
            await page.getByRole('button', { name: 'Continue', exact: true }).click(); await page.getByRole('button', { name: 'Save changes', exact: true }).click(); await page.getByRole('heading', { name: 'Edited Agent ' + width, exact: true }).waitFor(); await page.reload(); await page.getByRole('heading', { name: 'Edited Agent ' + width, exact: true }).waitFor(); const result = await page.evaluate(async (id) => (await fetch('/api/fixture/agents', { method: 'POST', body: JSON.stringify({ action: 'read', id, session: 'user-a' }) })).json(), id); assert.equal(result.agent.name, 'Edited Agent ' + width); assert.equal(await page.evaluate(() => window.__fixture.audit.fakeWrites), 0); });
        await task('agents-actions', width, async () => { await go('/agents', { connected: true }); await page.getByRole('button', { name: 'Pause schedule', exact: true }).click(); await page.getByRole('button', { name: 'Resume schedule', exact: true }).click(); await page.getByRole('button', { name: 'Run Now', exact: true }).click(); assert.ok(await page.evaluate(() => window.__fixture.audit.actions.some(x => x.name === 'run'))); await page.getByRole('link', { name: 'Open', exact: true }).first().click(); await page.getByRole('heading', { name: 'User A synthetic watch' }).waitFor(); await layout('agent-detail', width); });
        await task('notifications-mark-read-and-open', width, async () => { await go('/agents/notifications', { connected: true }); await page.getByRole('button', { name: 'Mark read' }).click(); await page.locator('[data-notification="notification-a"][data-read="true"]').waitFor(); await layout('notifications', width); await page.getByRole('link', { name: 'Open', exact: true }).click(); await page.getByRole('heading', { name: 'User A synthetic watch' }).waitFor(); assert.ok(await page.locator('[data-user-agent]').count()); });
        await task('pair-builder-preflight-handoff', width, async () => { await go('/agents/pair-builder', { connected: true }); await page.getByRole('button', { name: 'Run eligibility checks' }).click(); await page.getByText('Enter a valid base token and quote asset address.').waitFor(); await page.getByRole('textbox', { name: 'Base token' }).fill(BASE); await page.getByRole('textbox', { name: 'Quote asset' }).fill(QUOTE); await page.getByRole('button', { name: 'Run eligibility checks' }).click(); await page.getByText('Status Ready to create', { exact: false }).waitFor(); await layout('builder', width); await page.getByRole('link', { name: 'Create Secondary Pair', exact: true }).click(); await page.getByRole('heading', { name: 'Add market' }).waitFor(); });
        await task('secondary-preflight-lock-and-minimum', width, async () => { await go('/tokens/' + BASE, { connected: true }); assert.ok(await page.getByRole('button', { name: 'Secondary pair locked in this preview' }).isDisabled()); await page.locator('input').last().fill('0.1'); assert.ok(await page.getByRole('button', { name: 'Secondary pair locked in this preview', exact: true }).isDisabled()); await page.locator('input').last().fill('1'); assert.ok(await page.getByRole('button', { name: 'Secondary pair locked in this preview', exact: true }).isDisabled()); await layout('secondary', width); await page.evaluate(() => window.__fixture.patch({ ungraduated: true })); assert.ok(await page.getByRole('button', { name: 'Secondary pair locked in this preview', exact: true }).isDisabled()); });
        await task('secondary-wrong-chain-switch-locked', width, async () => { for (const preview of [true, false]) { await go('/tokens/' + BASE, { connected: true, chainId: 1, preview }); const sw = page.locator('[data-chain-action="switch"]'); assert.equal(await sw.count(), 1, 'one wrong-chain Switch button'); assert.ok(await sw.isVisible()); assert.ok(await sw.isEnabled()); assert.equal(await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).count(), 1); assert.equal(await page.getByRole('button', { name: 'Create secondary pair', exact: true }).count(), 0, 'no create button on a wrong chain'); assert.equal(await page.getByRole('button', { name: 'Secondary pair locked in this preview', exact: true }).count(), 0, 'Switch replaces the create button'); await sw.click(); await page.waitForFunction(() => window.__fixture.getState().chainId === 46630); await page.locator('[data-chain-action="switch"]').waitFor({ state: 'detached' }); const locked = page.getByRole('button', { name: 'Secondary pair locked in this preview', exact: true }); await locked.waitFor(); assert.ok(await locked.isDisabled(), 'hosted lock keeps creation disabled (preview=' + preview + ')'); assert.equal(await page.getByRole('button', { name: 'Create secondary pair', exact: true }).count(), 0, 'hosted lock holds even with fixture preview=' + preview); assert.equal(await page.getByText('Secondary pair signing is locked in this preview.', { exact: true }).count(), 1); } });
        await task('launch-review-keyboard', width, async () => { await go('/launch', { connected: true }); await page.getByRole('button', { name: /Continue/ }).click(); await page.getByText(/name.*(?:required|2)|Enter.*name/i).first().waitFor({ timeout: 1500 }).catch(() => { }); await page.getByPlaceholder('AI Dog', { exact: true }).fill('Synthetic launch'); await page.getByPlaceholder('AIDOG', { exact: true }).fill('SYN'); await page.getByRole('button', { name: /Continue/ }).click(); const choice = page.getByRole('button').filter({ hasText: 'USDG' }).filter({ hasText: 'Synthetic dollar' }); await choice.focus(); await page.keyboard.press('Enter'); await page.getByRole('button', { name: /Review|Continue/ }).last().click(); await page.getByText('Synthetic launch quoted in Synthetic dollar').waitFor(); await page.getByRole('button', { name: 'Save token details', exact: true }).click(); assert.ok(await page.getByRole('button', { name: 'Launch locked in this preview', exact: true }).isDisabled()); await layout('launch-review', width); await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: resolve(out, `${width}-launch-review.png`), fullPage: true }); });
        await task('preview-buy-sell-locked', width, async () => { await go('/pairs/' + PAIR, { connected: true }); for (const mode of ['Buy', 'Sell']) {
            await page.getByRole('button', { name: mode, exact: true }).click();
            await page.getByRole('textbox', { name: 'Amount', exact: true }).fill('1');
            assert.ok(await page.getByRole('button', { name: /locked|unavailable.*preview|preview.*locked/i }).isDisabled());
        } assert.equal(await page.evaluate(() => window.__fixture.audit.fakeWrites), 0); await layout('trading-preview', width); });
        await task('switch-rejection-launch', width, async () => { await go('/launch', { connected: true, chainId: 1, rejectSwitch: true }); await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).click(); assert.ok(await page.getByText(/rejected|cancell?ed|switch failed/i).count(), 'Launch catches switch rejection silently; no readable rejection feedback'); });
        await task('admin-disconnected-non-admin', width, async () => { await go('/admin'); assert.equal(await page.locator('[data-admin-secret]').count(), 0); assert.ok(await page.getByRole('button', { name: 'Sign in with wallet', exact: true }).isDisabled()); await page.evaluate(() => window.__fixture.patch({ connected: true })); await page.getByRole('button', { name: 'Sign in with wallet', exact: true }).click(); await page.getByText('This wallet is not authorized as an admin.').waitFor(); assert.equal(await page.locator('[data-admin-secret]').count(), 0); await layout('admin-non-admin', width); });
        await task('admin-session-gates', width, async () => { await go('/admin', { connected: true, address: ADMIN, admin: true }); await page.locator('[data-admin-secret]').waitFor(); await page.evaluate(B => window.__fixture.patch({ address: B }), B); await page.getByRole('heading', { name: 'Wallet mismatch' }).waitFor(); assert.equal(await page.locator('[data-admin-secret]').count(), 0); await page.evaluate(() => window.__fixture.patch({ connected: false })); await page.getByRole('heading', { name: 'Admin session locked' }).waitFor(); await page.evaluate(ADMIN => window.__fixture.patch({ connected: true, address: ADMIN, chainId: 1 }), ADMIN); await page.getByRole('heading', { name: 'Switch admin network' }).waitFor(); await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).first().click(); await page.locator('[data-admin-secret]').waitFor(); await layout('admin-authorized', width); });
        await task('secondary-readiness-and-accessible-labels', width, async () => {
            await go('/tokens/' + BASE, { connected: true });
            await page.getByRole('combobox', { name: 'Quote asset', exact: true }).selectOption(QUOTE);
            await page.getByRole('textbox', { name: 'Seed amount (SYN)', exact: true }).fill('1');
            for (const missingFunction of ['decimals', 'minSecondarySeedAmount', 'quoteSecondaryActivationFee', 'previewCurveForSupply']) {
                await page.evaluate(missingFunction => window.__fixture.patch({ missingFunction }), missingFunction);
                await page.getByRole('status').filter({ hasText: 'Waiting for current token decimals' }).waitFor();
                assert.ok(await page.getByRole('button', { name: 'Secondary pair locked in this preview' }).isDisabled());
            }
            await page.evaluate(() => window.__fixture.patch({ missingFunction: null, fetchingReads: true }));
            await page.getByRole('status').filter({ hasText: 'Waiting for current token decimals' }).waitFor();
            await page.evaluate(() => window.__fixture.patch({ fetchingReads: false, chainId: 1, rejectSwitch: true }));
            await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).click();
            await page.getByRole('alert').filter({ hasText: /cancel/i }).waitFor();
            await page.evaluate(() => window.__fixture.patch({ rejectSwitch: false }));
            await page.getByRole('button', { name: 'Switch to Robinhood Chain Testnet', exact: true }).click();
            assert.ok(await page.getByRole('button', { name: 'Secondary pair locked in this preview' }).isDisabled());
            assert.equal(await page.evaluate(() => window.__fixture.audit.fakeWrites), 0);
        });
        await task('portfolio-empty-loading-account-switch', width, async () => {
            await go('/portfolio', { connected: true, loading: true });
            assert.equal(await page.getByText('$100.00', { exact: true }).count(), 0);
            await page.evaluate(() => window.__fixture.patch({ loading: false }));
            await page.getByRole('tab', { name: 'Holdings', exact: true }).click();
            await page.getByRole('tabpanel').getByRole('link').filter({ hasText: 'SYN/USDG', visible: true }).first().waitFor();
            await page.evaluate(B => window.__fixture.patch({ address: B }), B);
            await page.getByText('No holdings yet.', { exact: false }).waitFor();
            assert.equal(await page.getByRole('tabpanel').getByRole('link').filter({ hasText: 'SYN/USDG', visible: true }).count(), 0);
        });
        await task('market-list-loading-empty-failure', width, async () => {
            for (const path of ['/', '/markets']) {
                await go(path, { loading: true });
                await layout('market-loading', width);
                await page.evaluate(() => window.__fixture.patch({ loading: false, empty: true }));
                await page.getByText(/No markets/i).first().waitFor();
                await layout('market-empty', width);
                await page.evaluate(() => window.__fixture.patch({ empty: false, error: true }));
                await page.getByText(/unavailable/i).first().waitFor();
                await layout('market-error', width);
                await page.evaluate(() => window.__fixture.patch({ error: false }));
                await page.locator('main a[href^="/pairs/"]').filter({ visible: true }).first().waitFor();
                await layout('market-loaded', width);
            }
        });
        await task('market-detail-pages', width, async () => {
            await go('/pairs/' + PAIR, { connected: true });
            await page.locator('[data-pair-trading-grid]').waitFor();
            await layout('native-detail', width);
            for (const name of ['Overview', 'Token', 'Creator', 'Market', 'Contracts']) {
                await page.getByRole('tab', {name, exact:true}).click();
                await layout('native-tab-'+name, width);
            }
            await page.evaluate(() => window.__fixture.patch({ error: true }));
            await page.getByText('Market data is temporarily unavailable.', { exact: true }).waitFor();
            await go('/discovery/markets/4663/uniswap-v4/' + PAIR, { connected: true });
            await page.getByRole('tab', { name: 'Pool', exact: true }).click();
            await page.getByText('Pool information', { exact: true }).waitFor();
            await layout('v4-detail', width);
            await page.getByRole('tab', { name: 'Token', exact: true }).click();
            await layout('token-detail', width);
            await page.evaluate(() => window.__fixture.patch({ error: true }));
            await page.getByRole('alert').filter({ hasText: 'Market could not load' }).getByRole('button', { name: 'Retry' }).click();
            await page.getByRole('tab', { name: 'Pool', exact: true }).waitFor();
        });
        await task('mobile-navigation', width, async () => { await go('/portfolio', { connected: true }); if (width < 1024) {
            await page.getByRole('button', { name: 'Menu', exact: true }).click();
            await page.getByRole('dialog').waitFor();
            await layout('nav-sheet', width);
            await page.getByRole('dialog').getByRole('link', { name: 'Agents', exact: true }).click();
            await page.waitForURL(origin + '/agents');
        }
        else {
            await page.locator('header').getByRole('link', { name: 'Agents', exact: true }).click();
            await page.waitForURL(origin + '/agents');
        } });
    }
    writeFileSync(resolve(out, 'browser-results.json'), JSON.stringify({ browser: browser.version(), results, requests, errors }, null, 2));
}
finally {
    if (browser)
        await browser.close();
    await new Promise(r => server.close(r));
    writeFileSync(resolve(out, 'browser-teardown.json'), JSON.stringify({ serverClosed: !server.listening }));
}
process.exitCode = process.exitCode || (results.every(x => x.pass) && requests.every(x => !x.blocked) ? 0 : 1);
