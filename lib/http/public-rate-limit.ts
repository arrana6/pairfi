import { trustedClientIdentity } from "@/lib/http/client-identity";

export type PublicReadBucket = "markets" | "discovery" | "search" | "ask" | "dyor" | "research";

const WINDOW_MS = 60_000;
const LIMITS: Record<PublicReadBucket, number> = {
  markets: 300,
  discovery: 300,
  search: 120,
  ask: 240,
  dyor: 240,
  /** Research Passport: each request fans out to Discovery/Native and optional explorer reads. */
  research: 30,
};

type Entry = { count: number; resetAt: number };

export type RateCounter = {
  increment(key: string, windowMs: number, now: number): Promise<{ count: number; resetAt: number }>;
};

type TestOverride = { limit: number; counter: RateCounter } | null;

let testOverride: TestOverride = null;
const memoryEntries = new Map<string, Entry>();

/** Test-only seam. Production refuses the override. */
export function setPublicRateLimitForTests(override: TestOverride) {
  if (process.env.NODE_ENV === "production") throw new Error("Public rate-limit test override is refused in production.");
  testOverride = override;
}

export function publicRateLimitBackend(env: Record<string, string | undefined> = process.env): "redis" | "memory" {
  return env.REDIS_URL?.trim() ? "redis" : "memory";
}

export function memoryRateCounter(entries: Map<string, Entry> = memoryEntries): RateCounter {
  return {
    async increment(key, windowMs, now) {
      const resetAt = windowReset(now, windowMs);
      const current = entries.get(key);
      if (!current || current.resetAt <= now) {
        const created = { count: 1, resetAt };
        entries.set(key, created);
        return created;
      }
      current.count += 1;
      return current;
    },
  };
}

type RedisLike = {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
};

/** Shared counter for a deployment with REDIS_URL. The key expires with the window. */
export function redisRateCounter(client: RedisLike): RateCounter {
  return {
    async increment(key, windowMs, now) {
      const resetAt = windowReset(now, windowMs);
      const count = await client.incr(key);
      if (count === 1) await client.expire(key, Math.max(1, Math.ceil(windowMs / 1000)));
      return { count, resetAt };
    },
  };
}

export function withPublicRateLimit<R extends Request, A extends unknown[]>(
  bucket: PublicReadBucket,
  handler: (req: R, ...args: A) => Promise<Response>,
) {
  return async (req: R, ...args: A): Promise<Response> => {
    const limited = await takePublicRateLimit(req, bucket);
    if (limited) return limited;
    return handler(req, ...args);
  };
}

export async function takePublicRateLimit(
  req: { headers: { get(name: string): string | null } },
  bucket: PublicReadBucket,
  env: Record<string, string | undefined> = process.env,
): Promise<Response | null> {
  const now = Date.now();
  const limit = testOverride?.limit ?? LIMITS[bucket];
  const counter = testOverride?.counter ?? (await defaultCounter(env));
  const identity = trustedClientIdentity(req, env);
  const windowId = Math.floor(now / WINDOW_MS);
  const { count, resetAt } = await counter.increment(`pairfi:rl:${bucket}:${identity}:${windowId}`, WINDOW_MS, now);
  if (count <= limit) return null;
  const retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
  return new Response(JSON.stringify({ error: "Too many requests.", code: "RATE_LIMITED" }), {
    status: 429,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "retry-after": String(retryAfter),
    },
  });
}

let redisCounter: RateCounter | null | undefined;

async function defaultCounter(env: Record<string, string | undefined>): Promise<RateCounter> {
  if (publicRateLimitBackend(env) !== "redis") return memoryRateCounter();
  if (redisCounter !== undefined) return redisCounter ?? memoryRateCounter();
  redisCounter = null;
  try {
    const Redis = (await import("ioredis")).default;
    const client = new Redis(env.REDIS_URL!.trim(), {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      lazyConnect: true,
      connectTimeout: 1500,
    });
    client.on("error", () => undefined);
    await client.connect();
    redisCounter = redisRateCounter(client);
    return redisCounter;
  } catch {
    redisCounter = null;
    return memoryRateCounter();
  }
}

function windowReset(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs + windowMs;
}
