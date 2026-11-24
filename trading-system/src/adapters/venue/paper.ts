import { randomUUID } from "node:crypto";
import { TradingError } from "../../domain/errors.ts";
import { FIXTURE_VENUE, ROBINHOOD_TESTNET_CHAIN_ID } from "../../domain/robinhood.ts";
import { spotPriceUsdMicro } from "../../domain/units.ts";
import { amountOut, quotedFee } from "../../engine/amm.ts";
import type { Store } from "../../db/store.ts";
import type { ExecutionVenue, FillReceipt, SubmitRequest } from "./types.ts";

/**
 * Paper settlement against the local Robinhood-shaped test book.
 * Fills are stored under the idempotency key. A second submit with the same key
 * returns the original fill and does not move reserves again.
 */
export class PaperVenue implements ExecutionVenue {
  readonly kind = "paper" as const;
  readonly label = FIXTURE_VENUE;
  submissions = 0;
  private readonly store: Store;
  private readonly clock: () => Date;

  constructor(store: Store, clock: () => Date = () => new Date()) {
    this.store = store;
    this.clock = clock;
  }

  getReceipt(idempotencyKey: string): FillReceipt | null {
    return this.store.getFill(idempotencyKey);
  }

  submit(request: SubmitRequest): FillReceipt {
    return this.store.transaction(() => {
      const existing = this.store.getFill(request.idempotencyKey);
      if (existing) return existing;

      const market = this.store.getMarket(request.pairId);
      if (!market) throw new TradingError("MARKET_NOT_FOUND", "Market is not on the paper test book", 404);
      if (market.chainId !== ROBINHOOD_TESTNET_CHAIN_ID) {
        throw new TradingError("VENUE_CHAIN_MISMATCH", "Paper test book is pinned to Robinhood Chain testnet 46630");
      }
      if (market.status === "PAUSED" || market.status === "DEPRECATED") {
        throw new TradingError("MARKET_HALTED", `Market is ${market.status}`);
      }

      const reserveBase = BigInt(market.reserveBase);
      const reserveQuote = BigInt(market.reserveQuote);
      const reserveIn = request.side === "BUY" ? reserveQuote : reserveBase;
      const reserveOut = request.side === "BUY" ? reserveBase : reserveQuote;
      const tokenIn = request.side === "BUY" ? market.quoteAddress : market.baseAddress;
      const tokenOut = request.side === "BUY" ? market.baseAddress : market.quoteAddress;
      const balance = this.store.getBalance(request.wallet, tokenIn);
      if (balance < request.amountIn) {
        throw new TradingError("INSUFFICIENT_BALANCE", "Paper ledger balance is below the order amount");
      }

      const output = amountOut(request.amountIn, reserveIn, reserveOut, market.feeBps);
      if (output <= 0n) throw new TradingError("AMOUNT_TOO_SMALL", "Quote output is zero");
      if (output < request.minOut) {
        throw new TradingError("SLIPPAGE_EXCEEDED", "Paper fill is below the signed minimum output");
      }

      const nextBase = request.side === "BUY" ? reserveBase - output : reserveBase + request.amountIn;
      const nextQuote = request.side === "BUY" ? reserveQuote + request.amountIn : reserveQuote - output;
      const quotePrice = BigInt(market.quotePriceUsdMicro);
      const price = spotPriceUsdMicro({
        reserveBase: nextBase,
        reserveQuote: nextQuote,
        baseDecimals: market.baseDecimals,
        quoteDecimals: market.quoteDecimals,
        quotePriceUsdMicro: quotePrice,
      });
      const quoteScale = 10n ** BigInt(market.quoteDecimals);
      const liquidity = (nextQuote * 2n * quotePrice) / quoteScale;
      const now = this.clock().toISOString();
      const fill: FillReceipt = {
        idempotencyKey: request.idempotencyKey,
        orderId: request.orderId,
        pairId: market.pairId,
        side: request.side,
        wallet: request.wallet.toLowerCase(),
        amountIn: request.amountIn.toString(),
        amountOut: output.toString(),
        fee: quotedFee(request.amountIn, market.feeBps).toString(),
        priceUsdMicro: price.toString(),
        txRef: `paper:${market.chainId}:${randomUUID()}`,
        createdAt: now,
      };
      const inserted = this.store.insertFill(fill);
      if (!inserted) return this.store.getFill(request.idempotencyKey) as FillReceipt;
      this.submissions += 1;
      this.store.updateBook(market.pairId, nextBase.toString(), nextQuote.toString(), price.toString(), liquidity.toString(), now);
      this.store.setBalance(request.wallet, tokenIn, balance - request.amountIn);
      this.store.setBalance(request.wallet, tokenOut, this.store.getBalance(request.wallet, tokenOut) + output);
      return fill;
    });
  }
}
