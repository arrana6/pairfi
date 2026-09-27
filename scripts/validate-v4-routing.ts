/**
 * Offline V4 routing helper checks.
 * Uses production helpers in lib/trading/v4 and lib/product/graduation.
 * Does not send transactions or read private keys.
 */
import assert from "node:assert/strict";
import { decodeAbiParameters } from "viem";
import { ROBINHOOD_CHAIN_ID, ROBINHOOD_TESTNET_CHAIN_ID } from "@/lib/chain/config";
import {
  HISTORICAL_UNIVERSAL_ROUTER_4663,
  UNISWAP_UNIVERSAL_ROUTER_VERSION,
  UNISWAP_V4_ROBINHOOD_4663,
  uniswapV4Infrastructure,
} from "@/lib/chain/uniswap";
import { canExecuteTrade, tradeExecutionSpender, tradingVenue } from "@/lib/product/graduation";
import {
  PAIRFI_LAUNCHED_TOKEN_DECIMALS,
  UR_COMMAND,
  V4_ACTION,
  V4_FEATURE_DISABLED,
  V4_ROUTE_MISMATCH,
  V4_ROUTING_METADATA_UNAVAILABLE,
  V4_WRONG_CHAIN,
  amountOutMinimum,
  derivePoolId,
  encodeExactInputSingle,
  permit2ApproveArgs,
  reconstructPoolKey,
  routingInputFromMarket,
  slippagePercentToBps,
  v4Erc20Spender,
  v4SwapSpender,
  validateV4Execution,
  zeroForOne,
} from "@/lib/trading/v4";

const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const TOKEN = "0x1111111111111111111111111111111111111111";
const HOOK = "0x2222222222222222222222222222222222222222";
const CURVE = "0x4444444444444444444444444444444444444444";
const V2_ROUTER = "0x5555555555555555555555555555555555555555";
/** Independent cast keccak of abi.encode(WETH, TOKEN, 3000, 60, HOOK). */
const EXPECTED_POOL_ID = "0xe6eaf04ea831525839166bc119f70a6a571e3b56d1df16068d31469dc3a14856";
const WRONG_FEE_POOL_ID = "0xb540b6e7a7e205b69c7f83a8061ba3e4fbb916c9b7822b260cca48f88914e75c";

function readyInput(overrides: Record<string, unknown> = {}) {
  return {
    baseToken: TOKEN,
    quoteToken: WETH,
    baseDecimals: PAIRFI_LAUNCHED_TOKEN_DECIMALS,
    quoteDecimals: 18,
    v4: {
      poolId: EXPECTED_POOL_ID,
      hook: HOOK,
      fee: 3000,
      tickSpacing: 60,
      currency0: WETH,
      currency1: TOKEN,
    },
    ...overrides,
  };
}

function testCurrencyOrderingAndPoolId() {
  const ready = reconstructPoolKey(readyInput());
  assert.equal(ready.ok, true);
  if (!ready.ok) return;
  assert.equal(ready.poolKey.currency0.toLowerCase(), WETH.toLowerCase());
  assert.equal(ready.poolKey.currency1.toLowerCase(), TOKEN.toLowerCase());
  assert.notEqual(ready.baseToken.toLowerCase(), ready.poolKey.currency0.toLowerCase());
  assert.equal(derivePoolId(ready.poolKey).toLowerCase(), EXPECTED_POOL_ID);
  assert.equal(ready.poolId.toLowerCase(), EXPECTED_POOL_ID);
  assert.equal(zeroForOne(ready.poolKey, WETH), true);
  assert.equal(zeroForOne(ready.poolKey, TOKEN), false);
  assert.throws(() => zeroForOne(ready.poolKey, CURVE));
}

function testWethAndTokenDirections() {
  const ready = reconstructPoolKey(readyInput());
  assert.equal(ready.ok, true);
  if (!ready.ok) return;
  assert.equal(zeroForOne(ready.poolKey, WETH), true, "WETH -> token is zeroForOne");
  assert.equal(zeroForOne(ready.poolKey, TOKEN), false, "token -> WETH is oneForZero");
}

function testPoolIdMismatchFailsClosed() {
  const wrongFee = reconstructPoolKey(readyInput({ v4: { poolId: EXPECTED_POOL_ID, hook: HOOK, fee: 500, tickSpacing: 60 } }));
  assert.equal(wrongFee.ok, false);
  if (wrongFee.ok) return;
  assert.equal(wrongFee.code, "POOL_ID_MISMATCH");
  assert.equal(wrongFee.message, V4_ROUTE_MISMATCH);

  const wrongHook = reconstructPoolKey(readyInput({ v4: { poolId: EXPECTED_POOL_ID, hook: CURVE, fee: 3000, tickSpacing: 60 } }));
  assert.equal(wrongHook.ok, false);

  const swappedSidecar = reconstructPoolKey(
    readyInput({ v4: { poolId: EXPECTED_POOL_ID, hook: HOOK, fee: 3000, tickSpacing: 60, currency0: TOKEN, currency1: WETH } }),
  );
  assert.equal(swappedSidecar.ok, false);
  if (!swappedSidecar.ok) assert.equal(swappedSidecar.code, "POOL_ID_MISMATCH");

  assert.notEqual(WRONG_FEE_POOL_ID, EXPECTED_POOL_ID);
}

function testMissingMetadata() {
  const missing = reconstructPoolKey({
    baseToken: TOKEN,
    quoteToken: WETH,
    baseDecimals: 18,
    quoteDecimals: 18,
    v4: { poolId: EXPECTED_POOL_ID, hook: HOOK },
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.code, "METADATA_UNAVAILABLE");
    assert.equal(missing.message, V4_ROUTING_METADATA_UNAVAILABLE);
  }

  const usdgMissingDecimals = reconstructPoolKey({
    baseToken: TOKEN,
    quoteToken: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
    baseDecimals: 18,
    v4: { poolId: EXPECTED_POOL_ID, hook: HOOK, fee: 3000, tickSpacing: 60 },
  });
  assert.equal(usdgMissingDecimals.ok, false);
}

function testUsdgSixDecimalsAcceptedWhenPresent() {
  const usdg = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
  const sorted0 = usdg.toLowerCase() < TOKEN.toLowerCase() ? usdg : TOKEN;
  const sorted1 = usdg.toLowerCase() < TOKEN.toLowerCase() ? TOKEN : usdg;
  const poolId = derivePoolId({
    currency0: sorted0 as `0x${string}`,
    currency1: sorted1 as `0x${string}`,
    fee: 3000,
    tickSpacing: 60,
    hooks: HOOK,
  });
  const ready = reconstructPoolKey({
    baseToken: TOKEN,
    quoteToken: usdg,
    baseDecimals: 18,
    quoteDecimals: 6,
    v4: { poolId, hook: HOOK, fee: 3000, tickSpacing: 60 },
  });
  assert.equal(ready.ok, true);
  if (ready.ok) assert.equal(ready.quoteDecimals, 6);
}

function testSlippageBigint() {
  assert.equal(amountOutMinimum(1_000_000n, 100n), 990_000n);
  assert.equal(amountOutMinimum(10n ** 36n, 50n), (10n ** 36n * 9950n) / 10_000n);
  assert.equal(slippagePercentToBps(1), 100n);
  assert.equal(slippagePercentToBps(0.5), 50n);
  assert.throws(() => amountOutMinimum(0n, 100n));
  assert.throws(() => amountOutMinimum(1n, 9999n));
  assert.throws(() => amountOutMinimum(100n, 10_000n));
  assert.throws(() => slippagePercentToBps(0));
}

function testFeatureFlagAndWrongChain() {
  const input = routingInputFromMarket({
    base: { address: TOKEN },
    quote: { address: WETH, decimals: 18 },
    v4: { poolId: EXPECTED_POOL_ID, hook: HOOK, fee: 3000, tickSpacing: 60, currency0: WETH, currency1: TOKEN },
    baseDecimals: 18,
  });
  const off = validateV4Execution({ enabled: false, chainId: ROBINHOOD_CHAIN_ID, input });
  assert.equal(off.ok, false);
  if (!off.ok) {
    assert.equal(off.code, "FEATURE_DISABLED");
    assert.equal(off.message, V4_FEATURE_DISABLED);
  }
  const testnet = validateV4Execution({ enabled: true, chainId: ROBINHOOD_TESTNET_CHAIN_ID, input });
  assert.equal(testnet.ok, false);
  if (!testnet.ok) {
    assert.equal(testnet.code, "WRONG_CHAIN");
    assert.equal(testnet.message, V4_WRONG_CHAIN);
  }
  const on = validateV4Execution({ enabled: true, chainId: ROBINHOOD_CHAIN_ID, input });
  assert.equal(on.ok, true);
  if (on.ok) {
    assert.equal(on.infra.universalRouter, UNISWAP_V4_ROBINHOOD_4663.universalRouter);
    assert.equal(on.infra.universalRouterVersion, UNISWAP_UNIVERSAL_ROUTER_VERSION);
    assert.notEqual(on.infra.universalRouter, HISTORICAL_UNIVERSAL_ROUTER_4663);
  }
}

function testSpenders() {
  const infra = uniswapV4Infrastructure(ROBINHOOD_CHAIN_ID);
  assert.ok(infra);
  assert.equal(uniswapV4Infrastructure(ROBINHOOD_TESTNET_CHAIN_ID), null);
  assert.equal(v4Erc20Spender(infra!).toLowerCase(), infra!.permit2.toLowerCase());
  assert.equal(v4SwapSpender(infra!).toLowerCase(), infra!.universalRouter.toLowerCase());
  assert.notEqual(v4Erc20Spender(infra!), v4SwapSpender(infra!));

  assert.equal(tradeExecutionSpender("v4", CURVE, V2_ROUTER), null);
  assert.equal(tradeExecutionSpender("v4", CURVE, V2_ROUTER, infra!.permit2), infra!.permit2);
  assert.equal(tradeExecutionSpender("v2", CURVE, V2_ROUTER, infra!.permit2), V2_ROUTER);
  assert.equal(tradeExecutionSpender("curve", CURVE, V2_ROUTER, infra!.permit2), CURVE);
  assert.equal(canExecuteTrade("curve", false), true);
  assert.equal(canExecuteTrade("v2", false), true);
  assert.equal(canExecuteTrade("v4", false), false);
}

function testVenuesUnchanged() {
  assert.equal(tradingVenue({ status: "ACTIVE_CURVE", graduationKind: "NONE", ammPool: null, v4: null }), "curve");
  assert.equal(
    tradingVenue({
      status: "GRADUATED",
      graduationKind: "V2",
      ammPool: "0x3333333333333333333333333333333333333333",
      v4: null,
    }),
    "v2",
  );
  assert.equal(
    tradingVenue({
      status: "GRADUATED",
      graduationKind: "V4",
      ammPool: null,
      v4: { poolId: EXPECTED_POOL_ID },
    }),
    "v4",
  );
}

function testExactInputEncoding() {
  const ready = reconstructPoolKey(readyInput());
  assert.equal(ready.ok, true);
  if (!ready.ok) return;
  const encoded = encodeExactInputSingle({
    poolKey: ready.poolKey,
    zeroForOne: true,
    amountIn: 10n ** 15n,
    amountOutMinimum: 1n,
    tokenIn: WETH,
    tokenOut: TOKEN,
    deadline: 1_800_000_000n,
  });
  assert.equal(encoded.commands, `0x${UR_COMMAND.V4_SWAP.toString(16).padStart(2, "0")}`);
  const [actions] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], encoded.inputs[0]);
  assert.equal(
    actions,
    `0x${[V4_ACTION.SWAP_EXACT_IN_SINGLE, V4_ACTION.SETTLE_ALL, V4_ACTION.TAKE_ALL].map((n) => n.toString(16).padStart(2, "0")).join("")}`,
  );
}

function testPermit2BoundedApprove() {
  const args = permit2ApproveArgs(WETH, UNISWAP_V4_ROBINHOOD_4663.universalRouter, 1_000n, 1_700_000_000n, 3600n);
  assert.equal(args.token.toLowerCase(), WETH.toLowerCase());
  assert.equal(args.spender, UNISWAP_V4_ROBINHOOD_4663.universalRouter);
  assert.equal(args.amount, 1_000n);
  assert.equal(args.expiration, 1_700_003_600n);
  assert.notEqual(args.amount, (1n << 160n) - 1n);
}

function main() {
  testCurrencyOrderingAndPoolId();
  testWethAndTokenDirections();
  testPoolIdMismatchFailsClosed();
  testMissingMetadata();
  testUsdgSixDecimalsAcceptedWhenPresent();
  testSlippageBigint();
  testFeatureFlagAndWrongChain();
  testSpenders();
  testVenuesUnchanged();
  testExactInputEncoding();
  testPermit2BoundedApprove();
  console.log("validate-v4-routing: ok");
}

main();
