/**
 * Dedicated Discovery writer RPC configuration.
 *
 * The writer reads DISCOVERY_RPC_URL only. Trading RPC names and the public
 * Robinhood endpoint are never inherited. Missing, invalid, or public
 * configuration fails closed before a socket is opened. The URL itself is
 * never included in error text.
 *
 * Range and CU/s limits prefer explicit capability settings. Missing settings
 * fail closed to today's defaults and do not lift the Alchemy Free 10-block
 * cap or the 300 CU/s pacer.
 */
import { isPublicRobinhoodRpc } from "./venues";

export class DiscoveryWriterRpcConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscoveryWriterRpcConfigError";
  }
}

/** Documented Alchemy Robinhood Free eth_getLogs range. PAYG lists unlimited. */
export const ALCHEMY_FREE_GETLOGS_BLOCKS = 10n;
export const ALCHEMY_FREE_CU_PER_SECOND = 300;
export const ALCHEMY_FREE_CU_PER_MONTH = 30_000_000;

export const ALCHEMY_CU_COST: Record<string, number> = {
  eth_chainId: 5,
  eth_blockNumber: 20,
  eth_getBlockByNumber: 20,
  eth_getBlockByHash: 20,
  eth_getLogs: 60,
  eth_getBlockReceipts: 20,
  eth_getTransactionByHash: 20,
  eth_call: 20,
};

const DEFAULT_CU_COST = 20;

export function isAlchemyRpcUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "alchemy.com" || host.endsWith(".alchemy.com");
  } catch {
    return false;
  }
}

function parseHttpsRpcUrl(raw: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new DiscoveryWriterRpcConfigError(`${label} is invalid. Refusing to open a Discovery writer RPC client.`);
  }
  if (parsed.protocol !== "https:") {
    throw new DiscoveryWriterRpcConfigError(`${label} must be an https URL. Refusing to open a Discovery writer RPC client.`);
  }
  if (!parsed.hostname) {
    throw new DiscoveryWriterRpcConfigError(`${label} is invalid. Refusing to open a Discovery writer RPC client.`);
  }
  return raw;
}

function requireApprovedWriterRpcUrl(raw: string, label: string): string {
  const url = parseHttpsRpcUrl(raw, label);
  if (isPublicRobinhoodRpc(url)) {
    throw new DiscoveryWriterRpcConfigError(
      `${label} points at the public Robinhood RPC. The Discovery writer refuses a public RPC fallback.`,
    );
  }
  return url;
}

/**
 * Writer transport URL. Reads DISCOVERY_RPC_URL only.
 * ROBINHOOD_MAINNET_RPC_URL, PAIRFI_LIVE_RPC_URL, and PUBLIC_RH_RPC are ignored.
 */
export function requireDiscoveryWriterRpcUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const dedicated = env.DISCOVERY_RPC_URL?.trim() ?? "";
  if (!dedicated) {
    throw new DiscoveryWriterRpcConfigError(
      "DISCOVERY_RPC_URL is required. The Discovery writer does not inherit ROBINHOOD_MAINNET_RPC_URL, PAIRFI_LIVE_RPC_URL, or the public Robinhood RPC.",
    );
  }
  return requireApprovedWriterRpcUrl(dedicated, "DISCOVERY_RPC_URL");
}

export function approvedWriterTransportUrls(
  env: Record<string, string | undefined> = process.env,
  explicit?: string,
): string[] {
  const direct = explicit?.trim();
  if (direct) return [requireApprovedWriterRpcUrl(direct, "Discovery RPC URL")];
  return [requireDiscoveryWriterRpcUrl(env)];
}

function configuredWriterRpcUrl(env: Record<string, string | undefined>): string | null {
  const dedicated = env.DISCOVERY_RPC_URL?.trim() ?? "";
  return dedicated || null;
}

function parsePositiveIntSetting(raw: string, label: string): number {
  if (!/^[1-9][0-9]*$/.test(raw)) {
    throw new DiscoveryWriterRpcConfigError(`${label} must be a positive base-10 integer.`);
  }
  return Number(raw);
}

/**
 * Inclusive block count. Null means the provider has no writer-enforced range cap.
 *
 * Explicit capability settings win. Missing settings fail closed to today's
 * defaults: Alchemy hostname still caps at 10 blocks. A non-Alchemy URL with
 * no capability setting keeps the historical uncapped writer behavior.
 */
export function discoveryGetLogsBlockLimit(
  env: Record<string, string | undefined> = process.env,
): bigint | null {
  const override = env.DISCOVERY_GETLOGS_MAX_BLOCKS?.trim() || env.DISCOVERY_RPC_GETLOGS_MAX_BLOCKS?.trim();
  if (override) {
    if (!/^[1-9][0-9]*$/.test(override)) {
      throw new DiscoveryWriterRpcConfigError(
        "DISCOVERY_GETLOGS_MAX_BLOCKS must be a positive base-10 integer.",
      );
    }
    return BigInt(override);
  }
  const provider = env.DISCOVERY_RPC_PROVIDER?.trim();
  if (provider) {
    return ALCHEMY_FREE_GETLOGS_BLOCKS;
  }
  const url = configuredWriterRpcUrl(env);
  if (!url || !isAlchemyRpcUrl(url)) return null;
  return ALCHEMY_FREE_GETLOGS_BLOCKS;
}

export function discoveryRpcCuPerSecond(
  env: Record<string, string | undefined> = process.env,
): number {
  const override = env.DISCOVERY_RPC_CU_PER_SECOND?.trim();
  if (!override) return ALCHEMY_FREE_CU_PER_SECOND;
  return parsePositiveIntSetting(override, "DISCOVERY_RPC_CU_PER_SECOND");
}

export function alchemyFreeCuBudgetEnabled(
  url: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.DISCOVERY_RPC_CU_PER_SECOND?.trim()) return true;
  const provider = env.DISCOVERY_RPC_PROVIDER?.trim();
  if (provider === "alchemy") return true;
  if (provider && provider !== "alchemy") return isAlchemyRpcUrl(url);
  return isAlchemyRpcUrl(url);
}

export function alchemyCuCost(method: string | undefined): number {
  if (!method) return DEFAULT_CU_COST;
  return ALCHEMY_CU_COST[method] ?? DEFAULT_CU_COST;
}

export function jsonRpcMethods(body: unknown): string[] {
  if (typeof body !== "string" || body.length === 0) return [];
  try {
    const parsed = JSON.parse(body) as unknown;
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const method = (row as { method?: unknown }).method;
      return typeof method === "string" ? [method] : [];
    });
  } catch {
    return [];
  }
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * Per-process Alchemy Free CU/s budget. 300 CU/s is the documented Free cap.
 * The bucket starts full so a single request is never delayed solely by startup.
 */
export class AlchemyCuBudget {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly cuPerSecond = ALCHEMY_FREE_CU_PER_SECOND,
    private readonly now: () => number = () => Date.now(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    this.tokens = cuPerSecond;
    this.updatedAt = this.now();
  }

  async take(cost: number): Promise<void> {
    const need = Math.max(1, cost);
    for (;;) {
      this.refill();
      if (this.tokens >= need) {
        this.tokens -= need;
        return;
      }
      const deficit = need - this.tokens;
      const waitMs = Math.max(10, Math.ceil((deficit / this.cuPerSecond) * 1000));
      await this.sleep(waitMs);
    }
  }

  private refill() {
    const now = this.now();
    const elapsed = Math.max(0, now - this.updatedAt);
    this.tokens = Math.min(this.cuPerSecond, this.tokens + (elapsed / 1000) * this.cuPerSecond);
    this.updatedAt = now;
  }
}

const processBudget = new AlchemyCuBudget();

export function discoveryWriterFetch(
  url: string,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: FetchLike = fetch,
  budget: AlchemyCuBudget = processBudget,
): FetchLike {
  const paced = alchemyFreeCuBudgetEnabled(url, env);
  const cuPerSecond = discoveryRpcCuPerSecond(env);
  const activeBudget =
    budget === processBudget && cuPerSecond !== ALCHEMY_FREE_CU_PER_SECOND ? new AlchemyCuBudget(cuPerSecond) : budget;
  return async (input, init) => {
    if (paced) {
      const methods = jsonRpcMethods(init?.body);
      const cost = methods.length === 0 ? DEFAULT_CU_COST : methods.reduce((sum, method) => sum + alchemyCuCost(method), 0);
      await activeBudget.take(cost);
    }
    return fetchImpl(input, init);
  };
}
