import fs from "node:fs";
import path from "node:path";
import { addressFromPrivateKey } from "../adapters/wallet/signature.ts";
import type { ExecutionFlags } from "../config.ts";
import { fixturesDir } from "../paths.ts";
import { parseUnits, parseUsd, spotPriceUsdMicro } from "../domain/units.ts";
import type { MarketRow, Store } from "./store.ts";

type FixtureBook = {
  fixtureLabel: string;
  sourceLabel: string;
  chainId: number;
  router: string;
  factory: string;
  dex: string;
  venue: string;
  feeBps: number;
  markets: Array<{
    pairId: string;
    symbol: string;
    base: { address: string; symbol: string; decimals: number };
    quote: { address: string; symbol: string; decimals: number; priceUsd: string };
    reserveBase: string;
    reserveQuote: string;
    priceUsd: string;
    volume24hUsd: string;
    change24hBps: number;
    status: string;
    candlesUsd: string[];
  }>;
  paperWallet: { usdg: string; weth: string; wbtc: string };
};

export function seedIfEmpty(store: Store, flags: ExecutionFlags, now = new Date()): void {
  const book = JSON.parse(fs.readFileSync(path.join(fixturesDir, "discovery-markets.json"), "utf8")) as FixtureBook;
  const wallet = addressFromPrivateKey(flags.paperSignerKey);
  for (const market of book.markets) {
    const pairId = market.pairId.toLowerCase();
    if (!store.getMarket(pairId)) {
      const reserveBase = parseUnits(market.reserveBase, market.base.decimals);
      const reserveQuote = parseUnits(market.reserveQuote, market.quote.decimals);
      const quotePrice = parseUsd(market.quote.priceUsd);
      const price = spotPriceUsdMicro({
        reserveBase,
        reserveQuote,
        baseDecimals: market.base.decimals,
        quoteDecimals: market.quote.decimals,
        quotePriceUsdMicro: quotePrice,
      });
      const quoteScale = 10n ** BigInt(market.quote.decimals);
      const liquidity = (reserveQuote * 2n * quotePrice) / quoteScale;
      const row: MarketRow = {
        pairId,
        chainId: book.chainId,
        symbol: market.symbol,
        baseAddress: market.base.address.toLowerCase(),
        baseSymbol: market.base.symbol,
        baseDecimals: market.base.decimals,
        quoteAddress: market.quote.address.toLowerCase(),
        quoteSymbol: market.quote.symbol,
        quoteDecimals: market.quote.decimals,
        quotePriceUsdMicro: quotePrice.toString(),
        venue: book.venue,
        router: book.router.toLowerCase(),
        factory: book.factory.toLowerCase(),
        dex: book.dex,
        reserveBase: reserveBase.toString(),
        reserveQuote: reserveQuote.toString(),
        feeBps: book.feeBps,
        priceUsdMicro: price.toString(),
        volume24hUsdMicro: parseUsd(market.volume24hUsd).toString(),
        liquidityUsdMicro: liquidity.toString(),
        change24hBps: market.change24hBps,
        volume15mUsdMicro: parseUsd("125000").toString(),
        volumePrev15mUsdMicro: parseUsd("100000").toString(),
        status: market.status,
        sourceLabel: book.sourceLabel,
        fixtureLabel: book.fixtureLabel,
        updatedAt: now.toISOString(),
      };
      store.insertMarket(row);
      store.setVolumeWindow(pairId, parseUsd("125000").toString(), parseUsd("100000").toString());
    }
    if (store.countCandles(pairId) === 0) {
      market.candlesUsd.forEach((close, index) => {
        const stamp = new Date(Date.UTC(2026, 10, 23, index, 0, 0)).toISOString();
        store.insertCandle({
          pairId,
          t: stamp,
          closeUsdMicro: parseUsd(close).toString(),
          volumeUsdMicro: parseUsd("100000").toString(),
          liquidityUsdMicro: parseUsd(market.pairId.endsWith("1") ? "5000000" : "1300000").toString(),
          });
      });
    }
  }

  const weth = book.markets[0];
  const wbtc = book.markets[1];
  store.creditIfMissing(wallet, weth.quote.address, parseUnits(book.paperWallet.usdg, weth.quote.decimals));
  store.creditIfMissing(wallet, weth.base.address, parseUnits(book.paperWallet.weth, weth.base.decimals));
  store.creditIfMissing(wallet, wbtc.base.address, parseUnits(book.paperWallet.wbtc, wbtc.base.decimals));
}
