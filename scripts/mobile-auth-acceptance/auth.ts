/* eslint-disable @typescript-eslint/no-explicit-any -- SDK and API boundary fixtures intentionally include partial and invalid responses. */
import assert from 'node:assert/strict';
import { POST as sessionPOST, DELETE as sessionDELETE } from '@/app/api/auth/session/route';
import { writeFileSync } from 'node:fs';
import { createMemoryAgentDefinitionStore, setAgentDefinitionStoreForTests } from '@/lib/agents/definitions/store';
import { createAgent, getMyAgentDetail, getAgentEditorState, listMyAgentCards, pauseAgent, resumeAgent, updateAgent, requestAgentRun } from '@/lib/agents/definitions/service';
import { getTemplate } from '@/lib/agents/definitions/templates';
import { setAgentsDatabaseForTests } from '@/lib/agents/db';
import { listNotifications } from '@/lib/agents/runtime/notifications';
import { GET as runGET } from '@/app/api/agents/runs/[id]/route';
import { GET as definitionGET } from '@/app/api/agents/definitions/[id]/route';
import { PATCH as notificationPATCH } from '@/app/api/agents/notifications/[id]/route';
import { GET as suggestionGET } from '@/app/api/agents/suggestions/[id]/route';
import { GET as proposalGET } from '@/app/api/agents/pair-builder/[proposalId]/route';
import { readAgentOwnerId } from '@/lib/agents/definitions/owner';
import { getSuggestion, getPairBuilder } from '@/lib/agents/live/service';
import { agentRequestIdentity } from '@/lib/agents/live/identity-context';
import { adminRoute } from '@/lib/admin/route';
const A = 'usr_' + 'a'.repeat(64), B = 'usr_' + 'b'.repeat(64), walletA = '0x' + '1'.repeat(40), walletB = '0x' + '2'.repeat(40), admin = '0x' + '3'.repeat(40), now = new Date('2026-10-19T00:00:00Z');
const g = globalThis as any;
g.__auth = { token: 'user-a', host: '127.0.0.1:43991', origin: null, adminToken: null };
g.__owners = { 'user-a': A, 'user-b': B };
const results: any[] = [];
async function check(name: string, fn: () => any) { try {
    await fn();
    results.push({ name, pass: true });
}
catch (e) {
    results.push({ name, pass: false, error: String(e) });
} console.log(name, results.at(-1).pass ? 'PASS' : 'FAIL'); }
const store = createMemoryAgentDefinitionStore();
setAgentDefinitionStoreForTests(store);
const t = getTemplate('rwa-scout');
const draft: any = { templateId: t.id, name: 'Synthetic private agent', instructions: 'Watch a synthetic local market for volume changes and keep results private.', strategyConfig: t.strategyConfig, schedulePreset: t.schedulePreset, enabled: true };
await createAgent(store, { ...draft, ownerId: A, ownerWallet: walletA }, { now, id: 'agent-a' });
await createAgent(store, { ...draft, name: 'User B private', ownerId: B, ownerWallet: walletB }, { now, id: 'agent-b' });
const notes = [{ id: 'note-a', ownerId: A, readAt: null }, { id: 'note-b', ownerId: B, readAt: null }];
const queries: any[] = [];
const suggestions = [{ id: 'suggestion-a', definitionId: 'agent-a', agentType: 'PAIR_SCOUT', baseToken: walletA, baseSymbol: 'SYN', quoteAsset: walletB, quoteSymbol: 'USDG', category: 'other', score: 80, confidence: 80, confidenceLabel: 'high', rationale: ['Synthetic private rationale'], signalData: {}, status: 'SUGGESTED', eligibility: 'Eligible now', creator: walletA, pairId: null, createdAt: now, expiresAt: new Date('2099-01-01') }];
const db: any = { agentNotification: { findMany: async ({ where }: any) => { queries.push({ table: 'notification', method: 'findMany', where }); return notes.filter(n => n.ownerId === where.ownerId); }, updateMany: async ({ where, data }: any) => { queries.push({ table: 'notification', method: 'updateMany', where }); const n = notes.find(n => n.id === where.id && n.ownerId === where.ownerId); if (n)
            Object.assign(n, data); return { count: n ? 1 : 0 }; } }, agentSuggestion: { findUnique: async ({ where }: any) => suggestions.find(s => s.id === where.id) || null }, agentDefinition: { findFirst: async ({ where }: any) => store.getDefinition(where.ownerId, where.id) }, agentPairProposal: { findUnique: async ({ where }: any) => where.id === 'proposal-a' ? { id: 'proposal-a', suggestion: suggestions[0] } : null } };
setAgentsDatabaseForTests(db);
await check('A and B list only their own agents', async () => { assert.deepEqual((await listMyAgentCards(store, A)).map(a => a.id), ['agent-a']); assert.deepEqual((await listMyAgentCards(store, B)).map(a => a.id), ['agent-b']); });
await check('foreign detail and editor IDs return null before related reads', async () => { let reads = 0; assert.equal(await getMyAgentDetail(store, B, 'agent-a', { read: async () => { reads++; throw Error('foreign data read'); } }), null); assert.equal(await getAgentEditorState(store, B, 'agent-a'), null); assert.equal(reads, 0); assert.ok(await getMyAgentDetail(store, A, 'agent-a')); });
await check('foreign update pause resume and run reject without mutation', async () => { const before = await store.getDefinition(A, 'agent-a'); for (const fn of [() => pauseAgent(store, B, 'agent-a'), () => resumeAgent(store, B, 'agent-a'), () => updateAgent(store, B, 'agent-a', { ...draft, ownerId: A }), () => requestAgentRun(store, B, 'agent-a', now, { execute: async () => { throw Error('must not execute'); } } as any)])
    await assert.rejects(fn); assert.deepEqual(await store.getDefinition(A, 'agent-a'), before); });
await check('authenticated route ignores forged query owner and header', async () => { g.__auth.token = 'user-b'; const r = await definitionGET(new Request('http://127.0.0.1:43991/api/agents/definitions/agent-a?ownerId=' + A, { headers: { 'x-pairfi-agent-owner': A } }), { params: Promise.resolve({ id: 'agent-a' }) }); assert.equal(r.status, 404); assert.ok(!(await r.text()).includes('Synthetic private agent')); });
await check('own definition route positive control', async () => { g.__auth.token = 'user-a'; const r = await definitionGET(new Request('http://127.0.0.1:43991/api/agents/definitions/agent-a'), { params: Promise.resolve({ id: 'agent-a' }) }); assert.equal(r.status, 200); assert.equal((await r.json()).agent.id, 'agent-a'); });
await check('missing auth malformed token legacy owner and cross origin rejected', async () => { for (const token of [null, 'invalid', A, 'own_11111111-1111-1111-1111-111111111111']) {
    g.__auth.token = token;
    assert.equal(await readAgentOwnerId(), null);
    const r = await definitionGET(new Request('http://127.0.0.1:43991/api/agents/definitions/agent-a'), { params: Promise.resolve({ id: 'agent-a' }) });
    assert.equal(r.status, 401);
} g.__auth.token = 'user-a'; g.__auth.origin = 'https://evil.invalid'; assert.equal(await readAgentOwnerId(), null); g.__auth.origin = null; });
await check('notification list and ID tamper preserve foreign unread state', async () => { assert.deepEqual((await listNotifications(B)).map((n: any) => n.id), ['note-b']); g.__auth.token = 'user-b'; const r = await notificationPATCH(new Request('http://127.0.0.1:43991/api/agents/notifications/note-a', { method: 'PATCH', body: JSON.stringify({ read: true, ownerId: A }) }), { params: Promise.resolve({ id: 'note-a' }) }); assert.equal(r.status, 404); assert.equal(notes[0].readAt, null); g.__auth.token = 'user-a'; assert.equal((await notificationPATCH(new Request('http://127.0.0.1:43991/api/agents/notifications/note-a', { method: 'PATCH', body: '{"read":true}' }), { params: Promise.resolve({ id: 'note-a' }) })).status, 200); assert.ok(notes[0].readAt); });
await check('private suggestion own positive and foreign denial', async () => { assert.equal((await agentRequestIdentity.run(A, () => getSuggestion('suggestion-a', now)))?.id, 'suggestion-a'); assert.equal(await agentRequestIdentity.run(B, () => getSuggestion('suggestion-a', now)), null); assert.equal(await agentRequestIdentity.run(null, () => getSuggestion('suggestion-a', now)), null); });
await check('suggestion API ID and caller tampering denied', async () => { g.__auth.token = 'user-b'; const r = await suggestionGET(new Request('http://127.0.0.1:43991/api/agents/suggestions/suggestion-a?caller=' + walletA), { params: Promise.resolve({ id: 'suggestion-a' }) }); assert.equal(r.status, 404); });
await check('linked private proposal ID and forged creator denied before chain read', async () => { g.__auth.token = 'user-b'; const r = await proposalGET(new Request('http://127.0.0.1:43991/api/agents/pair-builder/proposal-a?caller=' + walletA), { params: Promise.resolve({ proposalId: 'proposal-a' }) }); assert.equal(r.status, 404); assert.equal(await agentRequestIdentity.run(null, () => getPairBuilder('proposal-a', walletA, now)), null); });
await store.insertRun({ id: 'run-a', agentId: 'agent-a', startedAt: now.toISOString(), completedAt: now.toISOString(), status: 'completed', scannedAssets: 1, scannedPools: 1, scannedWallets: 0, signalsGenerated: 1, suggestionsCreated: 1, errorSummary: null, metadata: { chainWrite: false } });
await check('run ID tampering and forged owner headers cannot cross owners', async () => { g.__auth.token = 'user-b'; const req = new Request('http://127.0.0.1:43991/api/agents/runs/run-a?ownerId=' + A, { headers: { 'x-pairfi-agent-owner': A } }); assert.equal((await runGET(req, { params: Promise.resolve({ id: 'run-a' }) })).status, 404); g.__auth.token = 'user-a'; assert.equal((await runGET(req, { params: Promise.resolve({ id: 'run-a' }) })).status, 200); });
await check('reverse owner tampering and unknown IDs remain isolated', async () => { assert.equal(await getMyAgentDetail(store, A, 'agent-b'), null); await assert.rejects(() => pauseAgent(store, A, 'agent-b')); for (const id of ['missing', '../agent-b', 'agent-b%00', 'agent-b?ownerId=' + B])
    assert.equal(await getMyAgentDetail(store, A, id), null); assert.equal((await store.getDefinition(B, 'agent-b'))?.enabled, true); });
const adminId = 'c'.repeat(64), nonAdminId = 'd'.repeat(64);
g.__native = { adminSession: { findUnique: async ({ where }: any) => where.id === adminId ? { id: adminId, wallet: admin, expiresAt: new Date('2099-01-01'), user: { label: 'Synthetic Admin', roles: [] } } : where.id === nonAdminId ? { id: nonAdminId, wallet: walletA, expiresAt: new Date('2099-01-01'), user: { label: 'Forged admin label', roles: ['SUPER_ADMIN'] } } : null } };
g.__roles = async (wallet: string) => ({ DEFAULT_ADMIN_ROLE: wallet === admin });
let accesses = 0;
const protectedGET = adminRoute(undefined, async () => { accesses++; return Response.json({ secret: 'admin-only' }); });
await check('real admin route disconnected and non-admin gates', async () => { for (const sid of [null, 'invalid', nonAdminId]) {
    g.__auth.adminToken = sid;
    const r = await protectedGET(new Request('http://127.0.0.1:43991/api/admin/dashboard'), {});
    assert.equal(r.status, 401);
} assert.equal(accesses, 0); g.__auth.adminToken = adminId; assert.equal((await protectedGET(new Request('http://127.0.0.1:43991/api/admin/dashboard'), {})).status, 200); assert.equal(accesses, 1); });
await check('role revocation closes existing admin session', async () => { g.__roles = async () => ({ DEFAULT_ADMIN_ROLE: false }); assert.equal((await protectedGET(new Request('http://127.0.0.1:43991/api/admin/dashboard'), {})).status, 401); assert.equal(accesses, 1); });
await check('session cookie bridge returns only the verified owner and rejects foreign origins', async () => {
  const origin = 'http://127.0.0.1:43991';
  const request = (method: string, token = 'user-a', from = origin) => new Request(origin + '/api/auth/session', {method, headers: {origin: from, authorization: 'Bearer ' + token}});
  const response = await sessionPOST(request('POST'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {authenticated: true, ownerId: A});
  assert.equal(g.__cookieWrite.options.httpOnly, true);
  assert.equal(g.__cookieWrite.options.sameSite, 'strict');
  assert.equal((await sessionPOST(request('POST', 'user-a', 'https://foreign.invalid'))).status, 403);
  assert.equal((await sessionDELETE(request('DELETE', '', 'https://foreign.invalid'))).status, 403);
  assert.equal((await sessionPOST(request('POST', 'expired'))).status, 401);
  assert.equal(g.__cookieDelete, 'pairfi_user_session');
  assert.equal((await sessionDELETE(request('DELETE'))).status, 200);
});
writeFileSync(new URL('./evidence/auth-results.json', import.meta.url), JSON.stringify({ results, queries, scope: 'Actual RC2 services, ownership wrappers, route handlers and admin role recheck; deterministic identity-verifier, data store and chain-role boundaries; no real signature.' }, null, 2));
process.exitCode = results.every(r => r.pass) ? 0 : 1;
// Loopback task harness. Identity is supplied by the deterministic session fixture;
// creation, persistence, validation and owner checks below are the actual services.
let nextFixture = 0;
export async function fixtureAction(input: any) { const owner = input.session === 'user-b' ? B : input.session === 'user-a' ? A : null; if (!owner)
    return { ok: false, error: 'Sign in required.' }; try {
    if (input.action === 'create') {
        const record = await createAgent(store, { ...input.draft, ownerId: owner }, { now, id: 'browser-agent-' + (++nextFixture) });
        return { ok: true, agent: await getMyAgentDetail(store, owner, record.id) };
    }
    if (input.action === 'read')
        return { ok: true, agent: await getMyAgentDetail(store, owner, input.id) };
    if (input.action === 'pause')
        await pauseAgent(store, owner, input.id, now);
    else if (input.action === 'resume')
        await resumeAgent(store, owner, input.id, now);
    else if (input.action === 'update')
        await updateAgent(store, owner, input.id, input.draft, { now });
    else if (input.action === 'run')
        await requestAgentRun(store, owner, input.id, now, { acceptRun: async () => { } });
    else
        throw Error('Unknown fixture action');
    return { ok: true, agent: await getMyAgentDetail(store, owner, input.id) };
}
catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Failed' };
} }
