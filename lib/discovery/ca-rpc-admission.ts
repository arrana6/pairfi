/**
 * Fail-closed shared admission for Discovery contract-identification RPC.
 *
 * A new lookup must receive this admission before any RPC connection.
 * Missing configuration, timeout, connection failure, malformed replies, and
 * budget exhaustion all deny the lookup. This module never falls back to
 * process memory. Disabled lookup must not call it.
 *
 * Production admission uses Redis TIME and a rolling window. Application
 * clocks do not choose the shared window. Existing REDIS_URL metadata is not
 * treated as proof that the store is suitable. Live activation stays blocked
 * until that store is verified.
 */
import { randomBytes } from "node:crypto";
import { CA_LOOKUP_MAX_CALLS, CA_LOOKUP_TIMEOUT_MS } from "@/lib/discovery/ca-chain-lookup";

export const DISCOVERY_RPC_ADMIT_NAMESPACE = "dexomo:discovery:rpc-admit:v1";
export const DISCOVERY_RPC_ADMIT_WINDOW_MS = 60_000;
export const DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW = 20;
export const DISCOVERY_RPC_ADMIT_CALL_COST = CA_LOOKUP_MAX_CALLS;
export const DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW =
  DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW * DISCOVERY_RPC_ADMIT_CALL_COST;
export const DISCOVERY_RPC_ADMIT_MAX_CONCURRENT = 4;
export const DISCOVERY_RPC_ADMIT_LEASE_MS = 2_000;
export const DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS = 400;
export const DISCOVERY_RPC_ADMIT_MIN_LEASE_REMAINING_MS = CA_LOOKUP_TIMEOUT_MS;

export type RpcAdmissionDenyReason =
  | "missing_store"
  | "malformed_config"
  | "config_mismatch"
  | "timeout"
  | "unavailable"
  | "malformed_response"
  | "lookups"
  | "calls"
  | "concurrent"
  | "lease";

export type RpcAdmissionLease = {
  leaseId: string;
  owner: string;
  leaseMs: number;
  admittedAtMs: number;
};

export type RpcAdmissionDecision =
  | { ok: true; lease: RpcAdmissionLease }
  | { ok: false; reason: RpcAdmissionDenyReason };

export type RpcAdmissionRelease =
  | { ok: true }
  | { ok: false; reason: "missing" | "owner" | "timeout" | "unavailable" | "malformed_response" };

export type RpcAdmissionBudget = {
  windowMs: number;
  lookupsPerWindow: number;
  callsPerWindow: number;
  callCost: number;
  maxConcurrent: number;
  leaseMs: number;
  storeTimeoutMs: number;
};

export type RpcAdmissionStore = {
  admit(input: {
    nowMs: number;
    budget: RpcAdmissionBudget;
    leaseId: string;
    owner: string;
  }): Promise<unknown>;
  release(input: { leaseId: string; owner: string }): Promise<unknown>;
};

type RedisEvalClient = {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
};

const ADMIT_LUA = `
local lookupsKey = KEYS[1]
local callsKey = KEYS[2]
local leasesKey = KEYS[3]
local budgetKey = KEYS[4]
local lookupLimit = tonumber(ARGV[1])
local callLimit = tonumber(ARGV[2])
local callCost = tonumber(ARGV[3])
local maxConcurrent = tonumber(ARGV[4])
local leaseMs = tonumber(ARGV[5])
local windowMs = tonumber(ARGV[6])
local leaseId = ARGV[7]
local owner = ARGV[8]
local keyTtl = tonumber(ARGV[9])
if (not lookupLimit) or (not callLimit) or (not callCost) or (not maxConcurrent) or (not leaseMs) or (not windowMs) or (not keyTtl) then
  return {0, 'malformed'}
end
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local cfg = tostring(lookupLimit) .. ':' .. tostring(callLimit) .. ':' .. tostring(callCost) .. ':' .. tostring(maxConcurrent) .. ':' .. tostring(windowMs) .. ':' .. tostring(leaseMs)
local existing = redis.call('GET', budgetKey)
if existing and existing ~= cfg then
  return {0, 'config'}
end
if not existing then
  redis.call('SET', budgetKey, cfg)
end
local leases = redis.call('HGETALL', leasesKey)
for i = 1, #leases, 2 do
  local field = leases[i]
  local raw = leases[i + 1]
  local sep = string.find(raw, ':', 1, true)
  if (not sep) then
    redis.call('HDEL', leasesKey, field)
  else
    local exp = tonumber(string.sub(raw, 1, sep - 1))
    if (not exp) or exp <= now then
      redis.call('HDEL', leasesKey, field)
    end
  end
end
if redis.call('HLEN', leasesKey) >= maxConcurrent then
  return {0, 'concurrent'}
end
local cutoff = now - windowMs
local expired = redis.call('ZRANGEBYSCORE', lookupsKey, '-inf', cutoff)
for i = 1, #expired do
  redis.call('HDEL', callsKey, expired[i])
end
redis.call('ZREMRANGEBYSCORE', lookupsKey, '-inf', cutoff)
local lookups = redis.call('ZCARD', lookupsKey)
local members = redis.call('ZRANGE', lookupsKey, 0, -1)
local calls = 0
for i = 1, #members do
  local cost = tonumber(redis.call('HGET', callsKey, members[i]) or '0')
  if not cost then
    return {0, 'malformed'}
  end
  calls = calls + cost
end
if lookups >= lookupLimit then
  return {0, 'lookups'}
end
if calls + callCost > callLimit then
  return {0, 'calls'}
end
redis.call('ZADD', lookupsKey, now, leaseId)
redis.call('HSET', callsKey, leaseId, callCost)
redis.call('HSET', leasesKey, leaseId, tostring(now + leaseMs) .. ':' .. owner)
redis.call('PEXPIRE', lookupsKey, keyTtl)
redis.call('PEXPIRE', callsKey, keyTtl)
redis.call('PEXPIRE', leasesKey, keyTtl)
return {1, leaseId, owner, tostring(now + leaseMs), tostring(leaseMs)}
`;

const RELEASE_LUA = `
local leasesKey = KEYS[1]
local leaseId = ARGV[1]
local owner = ARGV[2]
local raw = redis.call('HGET', leasesKey, leaseId)
if not raw then
  return {0, 'missing'}
end
local sep = string.find(raw, ':', 1, true)
if not sep then
  return {0, 'malformed'}
end
if string.sub(raw, sep + 1) ~= owner then
  return {0, 'owner'}
end
redis.call('HDEL', leasesKey, leaseId)
return {1, 'released'}
`;

type TestStore = RpcAdmissionStore | null;

let testStore: TestStore | undefined;
let redisStore: RpcAdmissionStore | null | undefined;
let redisConnects = 0;

export function resetDiscoveryRpcAdmissionForTests() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Discovery RPC admission test reset is refused in production.");
  }
  testStore = undefined;
  redisStore = undefined;
  redisConnects = 0;
}

export function setDiscoveryRpcAdmissionStoreForTests(store: RpcAdmissionStore | null) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Discovery RPC admission test store is refused in production.");
  }
  testStore = store;
}

export function discoveryRpcAdmissionConnectsForTests(): number {
  return redisConnects;
}

export function discoveryRpcAdmissionNamespace(): string {
  return DISCOVERY_RPC_ADMIT_NAMESPACE;
}

export function discoveryRpcAdmissionScripts(): { admit: string; release: string } {
  return { admit: ADMIT_LUA, release: RELEASE_LUA };
}

function positiveInt(raw: string | undefined, fallback: number): number | null {
  if (raw == null || raw.trim() === "") return fallback;
  if (!/^[0-9]+$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value <= 0) return null;
  return value;
}

export function readRpcAdmissionBudget(
  env: Record<string, string | undefined> = process.env,
): RpcAdmissionBudget | null {
  const windowMs = positiveInt(env.DISCOVERY_RPC_ADMIT_WINDOW_MS, DISCOVERY_RPC_ADMIT_WINDOW_MS);
  const lookupsPerWindow = positiveInt(env.DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW, DISCOVERY_RPC_ADMIT_LOOKUPS_PER_WINDOW);
  const callsPerWindow = positiveInt(env.DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW, DISCOVERY_RPC_ADMIT_CALLS_PER_WINDOW);
  const maxConcurrent = positiveInt(env.DISCOVERY_RPC_ADMIT_MAX_CONCURRENT, DISCOVERY_RPC_ADMIT_MAX_CONCURRENT);
  const leaseMs = positiveInt(env.DISCOVERY_RPC_ADMIT_LEASE_MS, DISCOVERY_RPC_ADMIT_LEASE_MS);
  const storeTimeoutMs = positiveInt(env.DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS, DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS);
  if (
    windowMs == null ||
    lookupsPerWindow == null ||
    callsPerWindow == null ||
    maxConcurrent == null ||
    leaseMs == null ||
    storeTimeoutMs == null
  ) {
    return null;
  }
  if (callsPerWindow < DISCOVERY_RPC_ADMIT_CALL_COST) return null;
  if (leaseMs < DISCOVERY_RPC_ADMIT_MIN_LEASE_REMAINING_MS + storeTimeoutMs) return null;
  return {
    windowMs,
    lookupsPerWindow,
    callsPerWindow,
    callCost: DISCOVERY_RPC_ADMIT_CALL_COST,
    maxConcurrent,
    leaseMs,
    storeTimeoutMs,
  };
}

export function admissionKeys(): {
  lookups: string;
  calls: string;
  leases: string;
  budget: string;
} {
  return {
    lookups: `${DISCOVERY_RPC_ADMIT_NAMESPACE}:lookups`,
    calls: `${DISCOVERY_RPC_ADMIT_NAMESPACE}:calls`,
    leases: `${DISCOVERY_RPC_ADMIT_NAMESPACE}:leases`,
    budget: `${DISCOVERY_RPC_ADMIT_NAMESPACE}:budget`,
  };
}

export function admissionWindowKeys(_nowMs?: number, _windowMs?: number): {
  lookups: string;
  calls: string;
  leases: string;
} {
  const keys = admissionKeys();
  return { lookups: keys.lookups, calls: keys.calls, leases: keys.leases };
}

export function admissionBudgetFingerprint(budget: RpcAdmissionBudget): string {
  return [
    budget.lookupsPerWindow,
    budget.callsPerWindow,
    budget.callCost,
    budget.maxConcurrent,
    budget.windowMs,
    budget.leaseMs,
  ].join(":");
}

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("store timeout")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function deny(reason: RpcAdmissionDenyReason): RpcAdmissionDecision {
  return { ok: false, reason };
}

function parseAdmitReply(reply: unknown, lease: RpcAdmissionLease): RpcAdmissionDecision {
  if (!Array.isArray(reply) || reply.length < 2) return deny("malformed_response");
  const status = Number(reply[0]);
  if (status === 1) {
    if (reply[1] !== lease.leaseId || reply[2] !== lease.owner) return deny("malformed_response");
    const leaseMs = Number(reply[4] ?? lease.leaseMs);
    if (!Number.isFinite(leaseMs) || leaseMs <= 0) return deny("malformed_response");
    return { ok: true, lease: { ...lease, leaseMs } };
  }
  if (status !== 0) return deny("malformed_response");
  const reason = reply[1];
  if (reason === "lookups" || reason === "calls" || reason === "concurrent") return deny(reason);
  if (reason === "config") return deny("config_mismatch");
  if (reason === "malformed") return deny("malformed_response");
  return deny("malformed_response");
}

function parseReleaseReply(reply: unknown): RpcAdmissionRelease {
  if (!Array.isArray(reply) || reply.length < 2) return { ok: false, reason: "malformed_response" };
  const status = Number(reply[0]);
  if (status === 1 && reply[1] === "released") return { ok: true };
  if (status === 0 && reply[1] === "missing") return { ok: false, reason: "missing" };
  if (status === 0 && reply[1] === "owner") return { ok: false, reason: "owner" };
  return { ok: false, reason: "malformed_response" };
}

export function leaseHasRpcBudget(lease: RpcAdmissionLease, nowMs: number): boolean {
  return lease.leaseMs - (nowMs - lease.admittedAtMs) >= DISCOVERY_RPC_ADMIT_MIN_LEASE_REMAINING_MS;
}

export function redisAdmissionStore(client: RedisEvalClient): RpcAdmissionStore {
  return {
    async admit(input) {
      const keys = admissionKeys();
      const keyTtl = input.budget.windowMs + input.budget.leaseMs + 5_000;
      return client.eval(
        ADMIT_LUA,
        4,
        keys.lookups,
        keys.calls,
        keys.leases,
        keys.budget,
        input.budget.lookupsPerWindow,
        input.budget.callsPerWindow,
        input.budget.callCost,
        input.budget.maxConcurrent,
        input.budget.leaseMs,
        input.budget.windowMs,
        input.leaseId,
        input.owner,
        keyTtl,
      );
    },
    async release(input) {
      return client.eval(
        RELEASE_LUA,
        1,
        admissionKeys().leases,
        input.leaseId,
        input.owner,
      );
    },
  };
}

async function connectRedisStore(env: Record<string, string | undefined>): Promise<RpcAdmissionStore | null> {
  const url = env.REDIS_URL?.trim();
  if (!url) return null;
  if (redisStore !== undefined) return redisStore;
  redisConnects += 1;
  try {
    const Redis = (await import("ioredis")).default;
    const client = new Redis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      connectTimeout: DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS,
    });
    client.on("error", () => undefined);
    await withTimeout(client.connect(), DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS);
    redisStore = redisAdmissionStore(client);
    return redisStore;
  } catch {
    redisStore = null;
    return null;
  }
}

async function resolveStore(env: Record<string, string | undefined>): Promise<RpcAdmissionStore | null> {
  if (testStore !== undefined) return testStore;
  return connectRedisStore(env);
}

function newToken(): string {
  return randomBytes(16).toString("hex");
}

async function releaseLateAdmit(
  store: RpcAdmissionStore,
  pending: Promise<unknown>,
  lease: RpcAdmissionLease,
  timeoutMs: number,
) {
  try {
    const reply = await pending;
    const parsed = parseAdmitReply(reply, lease);
    if (!parsed.ok) return;
    await withTimeout(store.release({ leaseId: lease.leaseId, owner: lease.owner }), timeoutMs);
  } catch {
    /* fail closed: the lookup already denied RPC */
  }
}

export async function admitDiscoveryRpcLookup(input: {
  env?: Record<string, string | undefined>;
  nowMs?: () => number;
  store?: RpcAdmissionStore | null;
} = {}): Promise<RpcAdmissionDecision> {
  const env = input.env ?? process.env;
  const budget = readRpcAdmissionBudget(env);
  if (!budget) return deny("malformed_config");
  const store = input.store === undefined ? await resolveStore(env) : input.store;
  if (!store) return deny(env.REDIS_URL?.trim() ? "unavailable" : "missing_store");
  const nowMs = input.nowMs ?? Date.now;
  const admittedAtMs = nowMs();
  const lease: RpcAdmissionLease = {
    leaseId: newToken(),
    owner: newToken(),
    leaseMs: budget.leaseMs,
    admittedAtMs,
  };
  const pending = store.admit({
    nowMs: admittedAtMs,
    budget,
    leaseId: lease.leaseId,
    owner: lease.owner,
  });
  try {
    const reply = await withTimeout(pending, budget.storeTimeoutMs);
    const decision = parseAdmitReply(reply, lease);
    if (!decision.ok) return decision;
    if (!leaseHasRpcBudget(decision.lease, nowMs())) {
      await releaseDiscoveryRpcLookup({ lease: decision.lease, env, store });
      return deny("lease");
    }
    return decision;
  } catch (error) {
    void releaseLateAdmit(store, pending, lease, budget.storeTimeoutMs);
    const message = error instanceof Error ? error.message : "";
    if (message === "store timeout") return deny("timeout");
    return deny("unavailable");
  }
}

export async function releaseDiscoveryRpcLookup(input: {
  lease: RpcAdmissionLease;
  env?: Record<string, string | undefined>;
  store?: RpcAdmissionStore | null;
}): Promise<RpcAdmissionRelease> {
  const env = input.env ?? process.env;
  const budget = readRpcAdmissionBudget(env);
  const timeoutMs = budget?.storeTimeoutMs ?? DISCOVERY_RPC_ADMIT_STORE_TIMEOUT_MS;
  const store = input.store === undefined ? await resolveStore(env) : input.store;
  if (!store) return { ok: false, reason: "unavailable" };
  try {
    const reply = await withTimeout(
      store.release({ leaseId: input.lease.leaseId, owner: input.lease.owner }),
      timeoutMs,
    );
    return parseReleaseReply(reply);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message === "store timeout") return { ok: false, reason: "timeout" };
    return { ok: false, reason: "unavailable" };
  }
}

type LeaseRecord = { expiresAt: number; owner: string };
type AdmitEvent = { at: number; cost: number };

/**
 * In-process stand-in for the Redis Lua boundary.
 * Tests share one instance across simulated isolates.
 * Production lookup never constructs this store.
 */
export function createSimulatedAdmissionStore(options: {
  nowMs?: () => number;
  fail?: "timeout" | "unavailable" | "malformed" | null;
} = {}): RpcAdmissionStore & {
  snapshot(): {
    lookups: Map<string, number>;
    calls: Map<string, number>;
    leases: Map<string, LeaseRecord>;
    budget: string | null;
  };
  setFail(fail: "timeout" | "unavailable" | "malformed" | null): void;
} {
  const events = new Map<string, AdmitEvent>();
  const leases = new Map<string, LeaseRecord>();
  const lookups = new Map<string, number>();
  const calls = new Map<string, number>();
  let budgetFingerprint: string | null = null;
  let chain = Promise.resolve();
  let fail = options.fail ?? null;

  function locked<T>(work: () => T): Promise<T> {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  function refreshSnapshot(keys: ReturnType<typeof admissionKeys>) {
    lookups.set(keys.lookups, events.size);
    let total = 0;
    for (const event of events.values()) total += event.cost;
    calls.set(keys.calls, total);
  }

  function purge(nowMs: number, windowMs: number) {
    for (const [leaseId, record] of leases) {
      if (record.expiresAt <= nowMs) leases.delete(leaseId);
    }
    for (const [leaseId, event] of events) {
      if (event.at <= nowMs - windowMs) events.delete(leaseId);
    }
  }

  return {
    snapshot() {
      return { lookups, calls, leases, budget: budgetFingerprint };
    },
    setFail(next) {
      fail = next;
    },
    admit(input) {
      return locked(() => {
        if (fail === "timeout") throw new Error("store timeout");
        if (fail === "unavailable") throw new Error("store unavailable");
        if (fail === "malformed") return "not-an-array";
        const nowMs = options.nowMs ? options.nowMs() : input.nowMs;
        const keys = admissionKeys();
        const fingerprint = admissionBudgetFingerprint(input.budget);
        if (budgetFingerprint && budgetFingerprint !== fingerprint) return [0, "config"];
        if (!budgetFingerprint) budgetFingerprint = fingerprint;
        purge(nowMs, input.budget.windowMs);
        if (leases.size >= input.budget.maxConcurrent) return [0, "concurrent"];
        if (events.size >= input.budget.lookupsPerWindow) return [0, "lookups"];
        let callCount = 0;
        for (const event of events.values()) callCount += event.cost;
        if (callCount + input.budget.callCost > input.budget.callsPerWindow) return [0, "calls"];
        events.set(input.leaseId, { at: nowMs, cost: input.budget.callCost });
        leases.set(input.leaseId, { expiresAt: nowMs + input.budget.leaseMs, owner: input.owner });
        refreshSnapshot(keys);
        return [1, input.leaseId, input.owner, String(nowMs + input.budget.leaseMs), String(input.budget.leaseMs)];
      });
    },
    release(input) {
      return locked(() => {
        if (fail === "timeout") throw new Error("store timeout");
        if (fail === "unavailable") throw new Error("store unavailable");
        if (fail === "malformed") return { released: true };
        const record = leases.get(input.leaseId);
        if (!record) return [0, "missing"];
        if (record.owner !== input.owner) return [0, "owner"];
        leases.delete(input.leaseId);
        return [1, "released"];
      });
    },
  };
}

export function generousSimulatedAdmissionStoreForTests() {
  return createSimulatedAdmissionStore();
}
