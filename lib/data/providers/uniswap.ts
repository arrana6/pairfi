import { createPublicClient, http, parseAbi, type Address } from "viem";
import { cached, cacheKey } from "@/lib/data/cache";
import { UNISWAP_V2_FACTORY, WETH_ROBINHOOD, liveChainId, liveRpcUrl } from "@/lib/data/config";
import type { LivePool, LiveToken } from "@/lib/data/types";

const factoryAbi = parseAbi([
  "function allPairsLength() view returns (uint256)",
  "function allPairs(uint256) view returns (address)",
]);

const pairAbi = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112, uint112, uint32)",
]);

const erc20Abi = parseAbi([
  "function symbol() view returns (string)",
  "function name() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
]);

function client() {
  return createPublicClient({
    chain: { id: liveChainId(), name: "Robinhood Chain", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [liveRpcUrl()] } } },
    transport: http(liveRpcUrl(), { timeout: 12_000 }),
  });
}

function stub(address: string, extras: Partial<LiveToken> = {}): LiveToken {
  return {
    address: address.toLowerCase(),
    symbol: extras.symbol ?? "UNKNOWN",
    name: extras.name ?? "Unknown",
    decimals: extras.decimals ?? 18,
    imageUrl: null,
    coingeckoId: null,
    categories: [],
    description: null,
    website: null,
    twitter: null,
    telegram: null,
    discord: null,
    priceUsd: extras.priceUsd ?? null,
    change24h: extras.change24h ?? null,
    totalSupply: extras.totalSupply ?? null,
    fdvUsd: null,
    marketCapUsd: null,
  };
}

export async function uniswapFactoryPairCount(): Promise<number> {
  return cached(cacheKey(["uni", "len"]), 30_000, async () => {
    const n = await client().readContract({
      address: UNISWAP_V2_FACTORY,
      abi: factoryAbi,
      functionName: "allPairsLength",
    });
    return Number(n);
  });
}

async function readToken(address: Address): Promise<LiveToken> {
  const c = client();
  const [symbol, name, decimals, supply] = await Promise.all([
    c.readContract({ address, abi: erc20Abi, functionName: "symbol" }).catch(() => "UNKNOWN"),
    c.readContract({ address, abi: erc20Abi, functionName: "name" }).catch(() => "Unknown"),
    c.readContract({ address, abi: erc20Abi, functionName: "decimals" }).catch(() => 18),
    c.readContract({ address, abi: erc20Abi, functionName: "totalSupply" }).catch(() => 0n),
  ]);
  return stub(address, {
    symbol: String(symbol),
    name: String(name),
    decimals: Number(decimals),
    totalSupply: supply.toString(),
  });
}

export async function uniswapRecentPools(limit = 40): Promise<LivePool[]> {
  return cached(cacheKey(["uni", "recent", limit]), 60_000, async () => {
    const c = client();
    const length = await c.readContract({ address: UNISWAP_V2_FACTORY, abi: factoryAbi, functionName: "allPairsLength" });
    const n = Number(length);
    if (!Number.isFinite(n) || n <= 0) return [];
    const take = Math.min(limit, n);
    const indexes = Array.from({ length: take }, (_, i) => BigInt(n - 1 - i));
    const pairAddrs = await Promise.all(
      indexes.map((idx) =>
        c.readContract({ address: UNISWAP_V2_FACTORY, abi: factoryAbi, functionName: "allPairs", args: [idx] }).catch(() => null),
      ),
    );
    const addrs = pairAddrs.filter((a): a is Address => typeof a === "string" && a !== "0x0000000000000000000000000000000000000000");
    const meta = await Promise.all(
      addrs.map(async (pair) => {
        try {
          const [token0, token1, reserves] = await Promise.all([
            c.readContract({ address: pair, abi: pairAbi, functionName: "token0" }),
            c.readContract({ address: pair, abi: pairAbi, functionName: "token1" }),
            c.readContract({ address: pair, abi: pairAbi, functionName: "getReserves" }),
          ]);
          return { pair, token0, token1, reserves };
        } catch {
          return null;
        }
      }),
    );
    const tokenCache = new Map<string, LiveToken>();
    const uniqueTokens = [...new Set(meta.flatMap((m) => (m ? [m.token0.toLowerCase(), m.token1.toLowerCase()] : [])))];
    await Promise.all(
      uniqueTokens.map(async (t) => {
        tokenCache.set(t, await readToken(t as Address).catch(() => stub(t)));
      }),
    );

    const pools: LivePool[] = [];
    for (const m of meta) {
      if (!m) continue;
      const t0 = tokenCache.get(m.token0.toLowerCase()) ?? stub(m.token0);
      const t1 = tokenCache.get(m.token1.toLowerCase()) ?? stub(m.token1);
      const r0 = Number(m.reserves[0]) / 10 ** t0.decimals;
      const r1 = Number(m.reserves[1]) / 10 ** t1.decimals;
      const weth = WETH_ROBINHOOD.toLowerCase();
      // Prefer WETH/USDG as quote when present so discovery matches DEXOMO's quote-asset model.
      const quoteIs0 =
        t0.address === weth ||
        t0.symbol.toUpperCase() === "USDG" ||
        (!(t1.address === weth || t1.symbol.toUpperCase() === "USDG") && t0.address < t1.address);
      const base = quoteIs0 ? t1 : t0;
      const quote = quoteIs0 ? t0 : t1;
      const baseReserve = quoteIs0 ? r1 : r0;
      const quoteReserve = quoteIs0 ? r0 : r1;
      const priceQuote = baseReserve > 0 ? quoteReserve / baseReserve : null;
      pools.push({
        pairId: m.pair.toLowerCase(),
        address: m.pair.toLowerCase(),
        dex: "Uniswap V2 (Robinhood)",
        dexId: "uniswap-v2-robinhood",
        createdAt: null,
        base,
        quote,
        priceQuote,
        priceUsd: null,
        quotePriceUsd: null,
        change24h: null,
        quoteChange24h: null,
        volume24hUsd: null,
        liquidityUsd: null,
        fdvUsd: null,
        marketCapUsd: null,
        tx24h: null,
        buys24h: null,
        sells24h: null,
        buyers24h: null,
        sellers24h: null,
        lastTradeAt: null,
        source: "uniswap-v2",
      });
    }
    return pools;
  });
}

export async function uniswapPairTokens(pair: Address): Promise<{ token0: Address; token1: Address; reserve0: bigint; reserve1: bigint } | null> {
  try {
    const c = client();
    const [token0, token1, reserves] = await Promise.all([
      c.readContract({ address: pair, abi: pairAbi, functionName: "token0" }),
      c.readContract({ address: pair, abi: pairAbi, functionName: "token1" }),
      c.readContract({ address: pair, abi: pairAbi, functionName: "getReserves" }),
    ]);
    return { token0, token1, reserve0: reserves[0], reserve1: reserves[1] };
  } catch {
    return null;
  }
}
