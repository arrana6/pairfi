import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { addressFromPrivateKey } from "../src/adapters/wallet/signature.ts";
import { HttpDiscoveryClient } from "../src/adapters/discovery/http.ts";
import { HttpEvidenceClient } from "../src/adapters/evidence/http.ts";
import { ANVIL_DEV_PRIVATE_KEY } from "../src/domain/robinhood.ts";
import { TradingError } from "../src/domain/errors.ts";
import { tempSystem } from "./helpers.ts";

describe("adapters", () => {
  it("recovers the Anvil dev address from an EIP-191 signature", async () => {
    const { personalSign, recoverAddress } = await import("../src/adapters/wallet/signature.ts");
    const message = "PairFi Trading Intent\nchainId:46630";
    const signature = personalSign(message, ANVIL_DEV_PRIVATE_KEY);
    assert.equal(recoverAddress(message, signature), addressFromPrivateKey(ANVIL_DEV_PRIVATE_KEY));
    assert.equal(addressFromPrivateKey(ANVIL_DEV_PRIVATE_KEY), "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266");
  });

  it("maps the documented Discovery HTTP payloads and does not invent missing metrics", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/api/markets") {
        json(res, {
          markets: [
            {
              pairId: "0xabc",
              symbol: "WETH/USDG",
              base: { address: "0x111", symbol: "WETH", name: "Wrapped Ether" },
              quote: { address: "0x222", symbol: "USDG", decimals: 6, priceUsd: "1", type: "STABLECOIN" },
              priceUsd: "2500",
              volume24hUsd: null,
              liquidityUsd: "10",
              change24h: null,
              status: "GRADUATED",
              dataSource: "live",
              dex: "Uniswap V2 (Robinhood)",
            },
          ],
          count: 1,
          meta: { mode: "live", sources: ["geckoterminal"], generatedAt: "2026-11-24T00:00:00.000Z", warnings: [], chainId: 4663 },
        });
        return;
      }
      if (req.url?.startsWith("/api/markets/")) {
        json(res, { market: { pairId: "0xabc", symbol: "WETH/USDG", base: { address: "0x111", symbol: "WETH" }, quote: { address: "0x222", symbol: "USDG", decimals: 6, priceUsd: null }, priceUsd: null, status: "GRADUATED" } });
        return;
      }
      if (req.url?.startsWith("/api/pairs/") && req.url.includes("/chart")) {
        json(res, { bucket: "1h", candles: [{ t: "2026-11-24T00:00:00.000Z", o: "1", h: "1", l: "1", c: "1", cUsd: "2500", v: "5", liq: "9", n: 1 }], meta: { mode: "live" } });
        return;
      }
      if (req.url?.startsWith("/api/pairs/") && req.url.includes("/trades")) {
        json(res, { trades: [], meta: { mode: "live" } });
        return;
      }
      if (req.url === "/api/data/status") {
        json(res, { mode: "live", chainId: 4663, geckoTerminalPools: 3, uniswapV2PairCount: 10, warnings: [] });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await listen(server);
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const client = new HttpDiscoveryClient(`http://127.0.0.1:${port}`);
    const markets = await client.listMarkets();
    assert.equal(markets[0]?.symbol, "WETH/USDG");
    assert.equal(markets[0]?.volume24hUsd, null);
    assert.equal(markets[0]?.sourceLabel, "http:pairfi-discovery");
    assert.equal(markets[0]?.fixtureLabel, null);
    const detail = await client.getMarket("0xabc");
    assert.equal(detail?.priceUsd, null);
    const candles = await client.getChart("0xabc");
    assert.equal(candles[0]?.c, "2500");
    const status = await client.status();
    assert.equal(status.chainId, 4663);
    assert.equal(status.fixtureLabel, null);
    server.close();
  });

  it("fails closed when the pending Evidence Engine route is unavailable", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
    await listen(server);
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const client = new HttpEvidenceClient(`http://127.0.0.1:${port}`);
    await assert.rejects(
      () => client.analyze("0xabc", { priceUsd: null, change24h: null, volume24hUsd: null, liquidityUsd: null }),
      (error: unknown) => error instanceof TradingError && error.code === "EVIDENCE_UNAVAILABLE",
    );
    server.close();
  });

  it("labels fixture discovery on the seeded test book", async () => {
    const ctx = tempSystem();
    try {
      const status = await ctx.system.discovery.status();
      assert.equal(status.fixtureLabel, "discovery.robinhood-testnet.v1");
      const markets = await ctx.system.discovery.listMarkets();
      assert.equal(markets.length, 2);
      assert.equal(markets.every((market) => market.chainId === 46630), true);
      assert.equal(markets.every((market) => market.dataSource === "fixture"), true);
    } finally {
      ctx.system.close();
    }
  });
});

function json(res: http.ServerResponse, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(payload);
}

function listen(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
}
