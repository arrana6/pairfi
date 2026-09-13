// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice LOCAL FORK ONLY — prove PoolManager Swap sender/amount semantics for PairFi indexing.
///         Never broadcasts. Never uses a mainnet key.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {console2} from "forge-std/console2.sol";
import {Vm} from "forge-std/Vm.sol";

import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";

import {Robinhood4663ForkBase} from "./Robinhood4663ForkBase.sol";
import {V4UniversalRouterEncode} from "./V4UniversalRouterEncode.sol";

interface IUniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
    function poolManager() external view returns (address);
}

interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
    function allowance(address user, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);
}

interface IOfficialV4Quoter {
    struct QuoteExactSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 exactAmount;
        bytes hookData;
    }

    function quoteExactInputSingle(QuoteExactSingleParams memory params)
        external
        returns (uint256 amountOut, uint256 gasEstimate);
}

contract Robinhood4663V4SwapIndexingTest is Robinhood4663ForkBase {
    address internal constant UNIVERSAL_ROUTER = 0x8876789976dEcBfCbBbe364623C63652db8C0904;
    bytes32 internal constant SWAP_TOPIC = keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
    uint256 internal constant SLIPPAGE_BPS = 100;
    uint128 internal constant WETH_IN = 0.001 ether;

    struct ExactIn {
        PoolKey key;
        bool zeroForOne;
        uint128 amountIn;
        uint128 minOut;
        address tokenIn;
        address tokenOut;
    }

    struct ObservedSwap {
        bytes32 poolId;
        address sender;
        int128 amount0;
        int128 amount1;
        uint24 fee;
        address txFrom;
        address base;
        address quote;
        uint8 quoteDecimals;
        string kind;
    }

    function setUp() public override {
        super.setUp();
        require(block.chainid == 4663, "indexing proof requires a local 4663 fork");
        require(IUniversalRouter(UNIVERSAL_ROUTER).poolManager() == address(POOL_MANAGER), "UR PoolManager mismatch");
    }

    function test_pairFiV4SwapIndexingReceipts() public {
        (bytes32 pairId, address token, BondingCurve curve) = _launch(creator, "Index WETH Pup", "IWETH", WETH);
        _reachGraduation(curve, alice);
        vm.prank(bob);
        curve.graduate();
        IPairRegistry.V4Graduation memory rec = pairRegistry.getV4Graduation(pairId);
        uint128 liqBefore = locker.positionOf(pairId).liquidity;

        ObservedSwap memory buy = _swapAndObserve(alice, token, WETH, WETH_IN, 18, "BUY");
        assertEq(buy.poolId, rec.poolId, "buy poolId");
        assertEq(buy.txFrom, alice, "buy tx.from is the initiating wallet");
        assertTrue(buy.sender != alice, "buy event.sender is not the user");
        assertEq(buy.sender, UNIVERSAL_ROUTER, "buy event.sender is Universal Router");
        _assertBuySigns(buy);
        _emitJson(buy, pairId, rec.hook, rec.locker, rec.fee, rec.tickSpacing);

        uint256 aliceTokens = IERC20(token).balanceOf(alice);
        ObservedSwap memory sell = _swapAndObserve(alice, WETH, token, uint128(aliceTokens / 3), 18, "SELL");
        assertEq(sell.poolId, rec.poolId, "sell poolId");
        assertEq(sell.txFrom, alice, "sell tx.from");
        assertTrue(sell.sender != alice, "sell event.sender is not the user");
        assertEq(sell.sender, UNIVERSAL_ROUTER, "sell event.sender is Universal Router");
        _assertSellSigns(sell);
        _emitJson(sell, pairId, rec.hook, rec.locker, rec.fee, rec.tickSpacing);

        ObservedSwap memory bobBuy = _swapAndObserve(bob, token, WETH, WETH_IN, 18, "BUY");
        assertEq(bobBuy.txFrom, bob, "second wallet attribution");
        assertTrue(bobBuy.txFrom != alice, "wallets must stay distinct");
        assertEq(bobBuy.sender, UNIVERSAL_ROUTER);
        _emitJson(bobBuy, pairId, rec.hook, rec.locker, rec.fee, rec.tickSpacing);

        assertEq(locker.positionOf(pairId).liquidity, liqBefore, "locker liquidity unchanged");

        vm.prank(admin);
        factory.setLaunchConfig(
            PairFiFactory.LaunchConfig({
                totalSupply: TOTAL_SUPPLY, graduationTargetUsd: 100_000 ether, virtualQuoteBps: VIRTUAL_QUOTE_BPS
            })
        );
        (, address usdgToken, BondingCurve usdgCurve) = _launch(creator, "Index USDG Pup", "IUSDG", USDG);
        _reachGraduation(usdgCurve, alice);
        vm.prank(bob);
        usdgCurve.graduate();
        bytes32 usdgPairId = pairRegistry.pairIdFor(usdgToken, USDG);
        IPairRegistry.V4Graduation memory usdgRec = pairRegistry.getV4Graduation(usdgPairId);
        ObservedSwap memory usdgBuy = _swapAndObserve(alice, usdgToken, USDG, 1e6, 6, "BUY");
        assertEq(usdgBuy.poolId, usdgRec.poolId);
        assertEq(usdgBuy.quoteDecimals, 6);
        _assertBuySigns(usdgBuy);
        _emitJson(usdgBuy, usdgPairId, usdgRec.hook, usdgRec.locker, usdgRec.fee, usdgRec.tickSpacing);
    }

    function _assertBuySigns(ObservedSwap memory obs) internal pure {
        bool quoteIs0 = obs.quote < obs.base;
        int128 quoteDelta = quoteIs0 ? obs.amount0 : obs.amount1;
        int128 baseDelta = quoteIs0 ? obs.amount1 : obs.amount0;
        require(quoteDelta < 0 && baseDelta > 0, "BUY requires paid quote / received base");
    }

    function _assertSellSigns(ObservedSwap memory obs) internal pure {
        bool quoteIs0 = obs.quote < obs.base;
        int128 quoteDelta = quoteIs0 ? obs.amount0 : obs.amount1;
        int128 baseDelta = quoteIs0 ? obs.amount1 : obs.amount0;
        require(baseDelta < 0 && quoteDelta > 0, "SELL requires paid base / received quote");
    }

    function _swapAndObserve(
        address who,
        address tokenOut,
        address tokenIn,
        uint128 amountIn,
        uint8 quoteDecimals,
        string memory kind
    ) internal returns (ObservedSwap memory obs) {
        address base = keccak256(bytes(kind)) == keccak256("BUY") ? tokenOut : tokenIn;
        address quote = keccak256(bytes(kind)) == keccak256("BUY") ? tokenIn : tokenOut;
        PoolKey memory key = v4lm.derivePoolKey(base, quote);
        bool zeroForOne = tokenIn == Currency.unwrap(key.currency0);
        uint256 quotedOut = _quoteExactIn(key, zeroForOne, amountIn);
        uint128 minOut = uint128((quotedOut * (10_000 - SLIPPAGE_BPS)) / 10_000);
        _permit2ExactIn(who, tokenIn, UNIVERSAL_ROUTER, amountIn);
        vm.recordLogs();
        _executeExactIn(
            who,
            ExactIn({
                key: key,
                zeroForOne: zeroForOne,
                amountIn: amountIn,
                minOut: minOut,
                tokenIn: tokenIn,
                tokenOut: tokenOut
            })
        );
        obs = _lastPoolSwap(who, base, quote, quoteDecimals, kind);
        require(obs.poolId == PoolId.unwrap(key.toId()), "observed poolId");
    }

    function _lastPoolSwap(
        address txFrom,
        address base,
        address quote,
        uint8 quoteDecimals,
        string memory kind
    ) internal returns (ObservedSwap memory obs) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = logs.length; i > 0; i--) {
            Vm.Log memory log = logs[i - 1];
            if (log.emitter != address(POOL_MANAGER) || log.topics[0] != SWAP_TOPIC) continue;
            (int128 amount0, int128 amount1,,, , uint24 fee) =
                abi.decode(log.data, (int128, int128, uint160, uint128, int24, uint24));
            obs.poolId = log.topics[1];
            obs.sender = address(uint160(uint256(log.topics[2])));
            obs.amount0 = amount0;
            obs.amount1 = amount1;
            obs.fee = fee;
            obs.txFrom = txFrom;
            obs.base = base;
            obs.quote = quote;
            obs.quoteDecimals = quoteDecimals;
            obs.kind = kind;
            return obs;
        }
        revert("PoolManager Swap log missing");
    }

    function _emitJson(
        ObservedSwap memory obs,
        bytes32 pairId,
        address hook,
        address lockerAddr,
        uint24 poolFee,
        int24 tickSpacing
    ) internal {
        string memory head = string.concat(
            "PAIRFI_V4_SWAP_JSON:",
            '{"kind":"',
            obs.kind,
            '","poolId":"',
            vm.toString(obs.poolId),
            '","pairId":"',
            vm.toString(pairId),
            '","txFrom":"',
            vm.toString(obs.txFrom),
            '","sender":"',
            vm.toString(obs.sender),
            '"'
        );
        string memory mid = string.concat(
            ',"amount0":"',
            vm.toString(int256(obs.amount0)),
            '","amount1":"',
            vm.toString(int256(obs.amount1)),
            '","feePips":',
            vm.toString(uint256(obs.fee)),
            ',"base":"',
            vm.toString(obs.base),
            '","quote":"',
            vm.toString(obs.quote),
            '"'
        );
        string memory tail = string.concat(
            ',"quoteDecimals":',
            vm.toString(uint256(obs.quoteDecimals)),
            ',"hook":"',
            vm.toString(hook),
            '","locker":"',
            vm.toString(lockerAddr),
            '","fee":',
            vm.toString(uint256(poolFee)),
            ',"tickSpacing":',
            vm.toString(int256(tickSpacing)),
            "}"
        );
        console2.log(string.concat(head, mid, tail));
    }

    function _quoteExactIn(PoolKey memory key, bool zeroForOne, uint128 amountIn) internal returns (uint256 amountOut) {
        (amountOut,) = IOfficialV4Quoter(V4_QUOTER).quoteExactInputSingle(
            IOfficialV4Quoter.QuoteExactSingleParams({
                poolKey: key, zeroForOne: zeroForOne, exactAmount: amountIn, hookData: ""
            })
        );
        require(amountOut > 0, "quoter returned 0");
    }

    function _permit2ExactIn(address who, address token, address spender, uint256 amount) internal {
        vm.startPrank(who);
        IERC20(token).approve(PERMIT2, amount);
        IPermit2(PERMIT2).approve(token, spender, uint160(amount), uint48(block.timestamp + 3600));
        (uint160 allowed, uint48 expiration,) = IPermit2(PERMIT2).allowance(who, token, spender);
        require(allowed >= amount && expiration > block.timestamp, "Permit2 allowance missing");
        vm.stopPrank();
    }

    function _executeExactIn(address who, ExactIn memory swap) internal {
        (bytes memory commands, bytes[] memory inputs) = V4UniversalRouterEncode.exactInputSingle(
            swap.key, swap.zeroForOne, swap.amountIn, swap.minOut, swap.tokenIn, swap.tokenOut
        );
        vm.prank(who);
        IUniversalRouter(UNIVERSAL_ROUTER).execute(commands, inputs, block.timestamp + 600);
    }
}
