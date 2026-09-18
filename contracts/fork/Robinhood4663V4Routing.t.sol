// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice LOCAL FORK ONLY — PairFi V4 exact-input routing through the real Robinhood 4663
///         Universal Router, Permit2, and V4 Quoter. Never broadcasts. Never uses a mainnet key.

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {console2} from "forge-std/console2.sol";

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";

import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {IGraduationLocker} from "../src/interfaces/IGraduationLocker.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";
import {GraduationLocker} from "../src/v4/GraduationLocker.sol";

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

    function poolManager() external view returns (address);
}

contract Robinhood4663V4RoutingTest is Robinhood4663ForkBase {
    using StateLibrary for IPoolManager;

    address internal constant UNIVERSAL_ROUTER = 0x8876789976dEcBfCbBbe364623C63652db8C0904;
    address internal constant HISTORICAL_UNIVERSAL_ROUTER = 0x06AfBA43Fd06227fA663b0DAecF536f6EaA6bf99;
    address internal constant UNOFFICIAL_UR_20 = 0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77;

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

    function setUp() public override {
        super.setUp();
        _assertLocalFoundryFork();
        _assertOfficialRoutingInfra();
    }

    function test_wethPairFiTokenExactInputViaUniversalRouter() public {
        (bytes32 pairId, address token, BondingCurve curve) = _launchAndGraduateWeth("Route WETH Pup", "RWETH");
        _assertSidecarMatchesKey(pairId, token, WETH);
        _assertCurveClosed(curve);
        uint128 liqBefore = _lockerLiq(pairId);
        uint256 tokenOut = _swapAndLog(token, WETH, WETH_IN, "=== LOCAL FORK ONLY UR WETH -> TOKEN ===");
        _reverseAndLog(token, WETH, tokenOut / 3, liqBefore, pairId);
        _assertLockerFrozen(pairId, liqBefore);
    }

    function test_slippageMinOutTooHighReverts() public {
        (bytes32 pairId, address token, BondingCurve curve) = _launch(creator, "Slip WETH Pup", "SWETH", WETH);
        _reachGraduation(curve, alice);
        vm.prank(bob);
        curve.graduate();
        PoolKey memory key = v4lm.derivePoolKey(token, WETH);
        assertEq(PoolId.unwrap(key.toId()), pairRegistry.getV4Graduation(pairId).poolId);

        bool wethIs0 = WETH < token;
        uint256 quotedOut = _quoteExactIn(key, wethIs0, WETH_IN);
        _permit2ExactIn(alice, WETH, UNIVERSAL_ROUTER, WETH_IN);
        vm.expectRevert();
        _executeExactIn(
            alice,
            ExactIn({
                key: key,
                zeroForOne: wethIs0,
                amountIn: WETH_IN,
                minOut: uint128(quotedOut + 1),
                tokenIn: WETH,
                tokenOut: token
            })
        );
    }

    function test_wrongPoolKeyDoesNotMatchSidecarPoolId() public {
        (, address token, BondingCurve curve) = _launch(creator, "Key WETH Pup", "KWETH", WETH);
        _reachGraduation(curve, alice);
        vm.prank(bob);
        curve.graduate();
        IPairRegistry.V4Graduation memory sidecar = pairRegistry.getV4Graduation(curve.pairId());
        PoolKey memory key = v4lm.derivePoolKey(token, WETH);
        assertEq(PoolId.unwrap(key.toId()), sidecar.poolId);

        key.fee = 500;
        assertTrue(PoolId.unwrap(key.toId()) != sidecar.poolId, "wrong fee must fail poolId check");

        key = v4lm.derivePoolKey(token, WETH);
        key.tickSpacing = 10;
        assertTrue(PoolId.unwrap(key.toId()) != sidecar.poolId, "wrong tickSpacing must fail poolId check");

        key = v4lm.derivePoolKey(token, WETH);
        key.hooks = hook; // same hook; flip currencies if possible
        (key.currency0, key.currency1) = (key.currency1, key.currency0);
        assertTrue(PoolId.unwrap(key.toId()) != sidecar.poolId, "wrong currency order must fail poolId check");
    }

    function test_usdgPairFiTokenExactInputViaUniversalRouter() public {
        console2.log(usdgFundingMethod);
        vm.prank(admin);
        factory.setLaunchConfig(
            PairFiFactory.LaunchConfig({
                totalSupply: TOTAL_SUPPLY, graduationTargetUsd: 100_000 ether, virtualQuoteBps: VIRTUAL_QUOTE_BPS
            })
        );
        (, address token, BondingCurve curve) = _launch(creator, "Route USDG Pup", "RUSDG", USDG);
        _reachGraduation(curve, alice);
        vm.prank(bob);
        curve.graduate();
        _swapQuoteAssetForToken(token, USDG, 1e6);
    }

    function _assertLocalFoundryFork() internal view {
        require(block.chainid == 4663, "routing proof requires a local 4663 fork");
        require(address(this).code.length > 0, "routing proof must run inside Foundry, not on public 4663");
        vm.activeFork();
    }

    function _assertOfficialRoutingInfra() internal view {
        require(UNIVERSAL_ROUTER.code.length > 0, "Universal Router code missing");
        require(PERMIT2.code.length > 0, "Permit2 code missing");
        require(V4_QUOTER.code.length > 0, "V4 Quoter code missing");
        require(address(POOL_MANAGER).code.length > 0, "PoolManager code missing");
        require(WETH.code.length > 0, "WETH code missing");
        require(IUniversalRouter(UNIVERSAL_ROUTER).poolManager() == address(POOL_MANAGER), "UR PoolManager mismatch");
        require(IOfficialV4Quoter(V4_QUOTER).poolManager() == address(POOL_MANAGER), "Quoter PoolManager mismatch");
        require(UNIVERSAL_ROUTER != HISTORICAL_UNIVERSAL_ROUTER, "selected leftover UR");
        require(UNIVERSAL_ROUTER != UNOFFICIAL_UR_20, "selected unofficial UR 2.0");
    }

    function _launchAndGraduateWeth(string memory name, string memory symbol)
        internal
        returns (bytes32 pairId, address token, BondingCurve curve)
    {
        (pairId, token, curve) = _launch(creator, name, symbol, WETH);
        _reachGraduation(curve, alice);
        vm.prank(bob);
        curve.graduate();
    }

    function _assertSidecarMatchesKey(bytes32 pairId, address token, address quote) internal view {
        IPairRegistry.V4Graduation memory sidecar = pairRegistry.getV4Graduation(pairId);
        PoolKey memory key = v4lm.derivePoolKey(token, quote);
        assertEq(PoolId.unwrap(key.toId()), sidecar.poolId, "reconstructed PoolKey must match indexed poolId");
        assertEq(sidecar.hook, address(hook));
        assertEq(sidecar.fee, FEE);
        assertEq(sidecar.tickSpacing, TICK_SPACING);
        console2.log("universalRouter", UNIVERSAL_ROUTER);
        console2.log("poolManager", address(POOL_MANAGER));
        console2.log("permit2", PERMIT2);
        console2.log("quoter", V4_QUOTER);
        console2.log("weth", WETH);
        console2.logBytes32(sidecar.poolId);
    }

    function _assertCurveClosed(BondingCurve curve) internal {
        vm.expectRevert();
        curve.buy(1e15, 0, block.timestamp + 60);
        vm.expectRevert();
        curve.sell(1e15, 0, block.timestamp + 60);
    }

    function _lockerLiq(bytes32 pairId) internal view returns (uint128) {
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        uint128 liq = _ownedLiquidity(pos.poolId, address(locker), pos.tickLower, pos.tickUpper, pos.salt);
        assertGt(liq, 0);
        return liq;
    }

    function _swapAndLog(address token, address quote, uint128 amountIn, string memory title)
        internal
        returns (uint256 tokenOut)
    {
        console2.log(title);
        console2.log("input", amountIn);
        tokenOut = _swapQuoteAssetForToken(token, quote, amountIn);
    }

    function _reverseAndLog(address token, address quote, uint256 reverseIn, uint128 liqBefore, bytes32 pairId)
        internal
    {
        require(reverseIn > 0, "reverse in=0");
        PoolKey memory key = v4lm.derivePoolKey(token, quote);
        bool quoteIs0 = quote < token;
        uint256 quotedOut = _quoteExactIn(key, !quoteIs0, uint128(reverseIn));
        uint128 minOut = uint128((quotedOut * (10_000 - SLIPPAGE_BPS)) / 10_000);
        uint256 quoteBefore = IERC20(quote).balanceOf(alice);
        _permit2ExactIn(alice, token, UNIVERSAL_ROUTER, reverseIn);
        _executeExactIn(
            alice,
            ExactIn({
                key: key,
                zeroForOne: !quoteIs0,
                amountIn: uint128(reverseIn),
                minOut: minOut,
                tokenIn: token,
                tokenOut: quote
            })
        );
        uint256 received = IERC20(quote).balanceOf(alice) - quoteBefore;
        assertGe(received, minOut, "reverse output >= minimum");
        assertGt(received, 0);
        console2.log("=== LOCAL FORK ONLY UR TOKEN -> QUOTE ===");
        console2.log("reverse input", reverseIn);
        console2.log("reverse quoted", quotedOut);
        console2.log("reverse actual", received);
        console2.log("reverse minimum", minOut);
        console2.log("locker liquidity after", _lockerLiq(pairId));
        assertEq(_lockerLiq(pairId), liqBefore, "graduation locker liquidity must not change");
    }

    function _assertLockerFrozen(bytes32 pairId, uint128 liqBefore) internal {
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        assertEq(pos.liquidity, liqBefore);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.decreaseLiquidity(pairId, 1);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        locker.withdrawPrincipal(admin, 1);
    }

    function _swapQuoteAssetForToken(address token, address quote, uint128 amountIn) internal returns (uint256 tokenOut) {
        PoolKey memory key = v4lm.derivePoolKey(token, quote);
        bytes32 pairId = pairRegistry.pairIdFor(token, quote);
        assertEq(PoolId.unwrap(key.toId()), pairRegistry.getV4Graduation(pairId).poolId);
        IGraduationLocker.Position memory pos = locker.positionOf(pairId);
        uint128 liqBefore = pos.liquidity;
        bool quoteIs0 = quote < token;
        uint256 quotedOut = _quoteExactIn(key, quoteIs0, amountIn);
        uint128 minOut = uint128((quotedOut * (10_000 - SLIPPAGE_BPS)) / 10_000);
        uint256 tokenBefore = IERC20(token).balanceOf(alice);
        _permit2ExactIn(alice, quote, UNIVERSAL_ROUTER, amountIn);
        _executeExactIn(
            alice,
            ExactIn({
                key: key,
                zeroForOne: quoteIs0,
                amountIn: amountIn,
                minOut: minOut,
                tokenIn: quote,
                tokenOut: token
            })
        );
        tokenOut = IERC20(token).balanceOf(alice) - tokenBefore;
        assertGe(tokenOut, minOut);
        assertEq(_ownedLiquidity(pos.poolId, address(locker), pos.tickLower, pos.tickUpper, pos.salt), liqBefore);
        console2.log("quoted output", quotedOut);
        console2.log("actual output", tokenOut);
        console2.log("minimum output", minOut);
        console2.log("locker liquidity before", liqBefore);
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
