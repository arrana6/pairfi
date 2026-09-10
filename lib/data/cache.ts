import { createHash } from "node:crypto";

type Entry = { value: unknown; expires: number };

const memory = new Map<string, Entry>();
const MAX_MEMORY = 800;

let redis: { get(k: string): Promise<string | null>; set(k: string, v: string, ex: "EX", t: number): Promise<unknown> } | null | undefined;
let redisTried = false;

async function getRedis() {
  if (redisTried) return redis;
  redisTried = true;
  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    redis = null;
    return null;
  }
  try {
    const Redis = (await import("ioredis")).default;
    const client = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: true, connectTimeout: 1500 });
    client.on("error", () => {
      /* in-memory fallback */
    });
    await client.connect().catch(() => undefined);
    redis = client;
    return redis;
  } catch {
    redis = null;
    return null;
  }
}

function prune() {
  if (memory.size < MAX_MEMORY) return;
  const now = Date.now();
  for (const [k, v] of memory) {
    if (v.expires < now) memory.delete(k);
  }
  if (memory.size < MAX_MEMORY) return;
  const extra = memory.size - MAX_MEMORY + 50;
  let i = 0;
  for (const k of memory.keys()) {
    memory.delete(k);
    if (++i >= extra) break;
  }
}

export function cacheKey(parts: unknown[]): string {
  return createHash("sha1").update(JSON.stringify(parts)).digest("hex");
}

export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = memory.get(key);
  if (hit && hit.expires > now) return hit.value as T;

  const r = await getRedis();
  if (r) {
    try {
      const raw = await r.get(`pairfi:${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        memory.set(key, { value: parsed, expires: now + ttlMs });
        return parsed;
      }
    } catch {
      /* ignore redis read */
    }
  }

  const value = await fn();
  memory.set(key, { value, expires: now + ttlMs });
  prune();
  if (r) {
    try {
      await r.set(`pairfi:${key}`, JSON.stringify(value), "EX", Math.max(1, Math.ceil(ttlMs / 1000)));
    } catch {
      /* ignore redis write */
    }
  }
  return value;
}
