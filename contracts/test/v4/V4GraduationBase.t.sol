// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice PRODUCTION TARGET — Uniswap V4 graduation tests.

import {BaseTest} from "../BaseTest.t.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";

import {PairFiFactory} from "../../src/core/PairFiFactory.sol";
import {BondingCurve} from "../../src/bonding/BondingCurve.sol";
import {IBondingCurve} from "../../src/interfaces/IBondingCurve.sol";
import {IPairRegistry} from "../../src/interfaces/IPairRegistry.sol";
import {IAssetRegistry} from "../../src/interfaces/IAssetRegistry.sol";
import {PairFiGraduationHook} from "../../src/v4/PairFiGraduationHook.sol";
import {GraduationLocker} from "../../src/v4/GraduationLocker.sol";
import {V4LiquidityManager} from "../../src/v4/V4LiquidityManager.sol";
import {V4PriceMath} from "../../src/v4/V4PriceMath.sol";
import {MockERC20} from "../../src/mocks/MockERC20.sol";
import {MockAggregatorV3} from "../../src/mocks/MockAggregatorV3.sol";

contract LiquidityAttacker is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function attack(PoolKey calldata key, IPoolManager.ModifyLiquidityParams calldata params) external {
        manager.unlock(abi.encode(key, params, msg.sender));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not pm");
        (PoolKey memory key, IPoolManager.ModifyLiquidityParams memory params,) =
            abi.decode(data, (PoolKey, IPoolManager.ModifyLiquidityParams, address));
        manager.modifyLiquidity(key, params, "");
        return "";
    }
}

/// @dev Donates to in-range LPs so tests can prove fee growth without decreasing principal.
contract DonateRouter is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function donate(PoolKey calldata key, uint256 amount0, uint256 amount1) external {
        manager.unlock(abi.encode(key, amount0, amount1, msg.sender));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not pm");
        (PoolKey memory key, uint256 amount0, uint256 amount1, address payer) =
            abi.decode(data, (PoolKey, uint256, uint256, address));
        manager.donate(key, amount0, amount1, "");
        if (amount0 > 0) {
            manager.sync(key.currency0);
            IERC20(Currency.unwrap(key.currency0)).transferFrom(payer, address(manager), amount0);
            manager.settle();
        }
        if (amount1 > 0) {
            manager.sync(key.currency1);
            IERC20(Currency.unwrap(key.currency1)).transferFrom(payer, address(manager), amount1);
            manager.settle();
        }
        return "";
    }
}

/// @dev Third-party LP helper. The router is the V4 position owner (`sender` in the hook).
contract LiquidityRouter is IUnlockCallback {
    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function modify(PoolKey calldata key, IPoolManager.ModifyLiquidityParams calldata params) external {
        manager.unlock(abi.encode(key, params, msg.sender));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not pm");
        (PoolKey memory key, IPoolManager.ModifyLiquidityParams memory params, address payer) =
            abi.decode(data, (PoolKey, IPoolManager.ModifyLiquidityParams, address));
        (BalanceDelta delta,) = manager.modifyLiquidity(key, params, "");
        _settle(key.currency0, delta.amount0(), payer);
        _settle(key.currency1, delta.amount1(), payer);
        return "";
    }

    function _settle(Currency currency, int128 amt, address payer) internal {
        if (amt == 0) return;
        address token = Currency.unwrap(currency);
        if (amt < 0) {
            uint256 need = uint256(uint128(-amt));
            manager.sync(currency);
            IERC20(token).transferFrom(payer, address(manager), need);
            manager.settle();
        } else {
            manager.take(currency, payer, uint256(uint128(amt)));
        }
    }
}

contract MockPositionNft is ERC721 {
    uint256 public nextId = 1;

    constructor() ERC721("Mock POSM", "POSM") {}

    function mintTo(address to) external returns (uint256 id) {
        id = nextId++;
        _mint(to, id);
    }
}

/// @dev Elastic-supply quote: balances change without a transfer (not fee-on-transfer).
contract RebasingQuote is ERC20 {
    constructor() ERC20("Rebase", "RBS") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// @notice Reduce `who`'s balance in place. This is the unsupported rebasing behavior.
    function rebaseDown(address who, uint256 bps) external {
        uint256 burnAmt = (balanceOf(who) * bps) / 10_000;
        if (burnAmt > 0) _burn(who, burnAmt);
    }
}

contract ArmableFeeOnTransfer is ERC20 {
    bool public armed;

    constructor() ERC20("FoT", "FOT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm() external {
        armed = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (armed && from != address(0) && to != address(0) && value > 100) {
            super._update(from, to, value - 100);
            super._update(from, address(0xFEE), 100);
        } else {
            super._update(from, to, value);
        }
    }
}

abstract contract V4GraduationBase is BaseTest {
    using StateLibrary for IPoolManager;

    PoolManager internal poolManager;
    PairFiGraduationHook internal hook;
    GraduationLocker internal locker;
    V4LiquidityManager internal v4lm;
    LiquidityAttacker internal attacker;
    LiquidityRouter internal lpRouter;
    DonateRouter internal donateRouter;

    function setUp() public virtual override {
        super.setUp();
        _installV4();
        nvda.mint(alice, type(uint128).max);
        usdg.mint(alice, type(uint128).max);
    }

    function _installV4() internal {
        poolManager = new PoolManager(admin);
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        address hookAddr = address(flags);
        locker = new GraduationLocker(IPoolManager(address(poolManager)), pairRegistry, hookAddr, 3000, 60);
        hook = _deployHook(address(locker));
        v4lm = new V4LiquidityManager(
            address(access), address(pairRegistry), address(poolManager), address(locker), address(hook), 3000, 60
        );
        locker.setLiquidityManager(address(v4lm));
        attacker = new LiquidityAttacker(IPoolManager(address(poolManager)));
        lpRouter = new LiquidityRouter(IPoolManager(address(poolManager)));
        donateRouter = new DonateRouter(IPoolManager(address(poolManager)));

        factory = new PairFiFactory(
            PairFiFactory.Deps({
                accessManager: address(access),
                assetRegistry: address(assetRegistry),
                pairRegistry: address(pairRegistry),
                feeManager: address(feeManager),
                emergencyManager: address(emergencyManager),
                oracleAdapter: address(oracle),
                tokenFactory: address(tokenFactory),
                curveFactory: address(curveFactory),
                liquidityManager: address(liquidityManager),
                v4LiquidityManager: address(v4lm),
                treasury: address(treasury)
            }),
            PairFiFactory.LaunchConfig({
                totalSupply: TOTAL_SUPPLY, graduationTargetUsd: GRADUATION_USD, virtualQuoteBps: VIRTUAL_QUOTE_BPS
            })
        );

        vm.startPrank(admin);
        pairRegistry.setFactory(address(factory));
        tokenFactory.setLaunchFactory(address(factory));
        curveFactory.setLaunchFactory(address(factory));
        vm.stopPrank();
    }

    function _deployHook(address initializer_) internal returns (PairFiGraduationHook deployed) {
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        address hookAddr = address(flags);
        bytes memory args = abi.encode(IPoolManager(address(poolManager)), initializer_);
        deployCodeTo("PairFiGraduationHook.sol:PairFiGraduationHook", args, hookAddr);
        deployed = PairFiGraduationHook(hookAddr);
        assertEq(uint160(address(deployed)) & Hooks.ALL_HOOK_MASK, flags);
    }

    function _reachGraduation(BondingCurve curve) internal {
        address quote = curve.quoteAsset();
        uint256 huge = IERC20(quote).balanceOf(alice) / 2;
        if (huge == 0) huge = curve.graduationTarget() * 4;
        _buy(curve, alice, huge);
        assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATING));
    }

    function _slot0(bytes32 poolId)
        internal
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)
    {
        return IPoolManager(address(poolManager)).getSlot0(PoolId.wrap(poolId));
    }
}

contract V4PriceMathTest is BaseTest {
    function test_encodeSqrtRatio_18_18_token0Base() public pure {
        // 1 token = 0.01 WETH → quotePer1e18Base = 1e16, base < quote
        address base = address(0x1);
        address quote = address(0x2);
        uint160 p = V4PriceMath.sqrtPriceX96FromCurvePrice(base, quote, 1e16);
        uint160 expected = V4PriceMath.encodeSqrtRatioX96(1e16, 1e18);
        assertEq(p, expected);
    }

    function test_encodeSqrtRatio_18_18_token0Quote() public pure {
        address base = address(0x2);
        address quote = address(0x1);
        uint160 p = V4PriceMath.sqrtPriceX96FromCurvePrice(base, quote, 1e16);
        uint160 expected = V4PriceMath.encodeSqrtRatioX96(1e18, 1e16);
        assertEq(p, expected);
    }

    function test_encodeSqrtRatio_18_6() public pure {
        // 1 token = 1 USDG (6 decimals) → quotePer1e18Base = 1e6
        address base = address(0x1);
        address quote = address(0x2);
        uint160 p = V4PriceMath.sqrtPriceX96FromCurvePrice(base, quote, 1e6);
        assertEq(p, V4PriceMath.encodeSqrtRatioX96(1e6, 1e18));
    }

    function test_fullRangeTicks_spacing60() public pure {
        (int24 lo, int24 hi) = V4PriceMath.fullRangeTicks(60);
        assertEq(lo, TickMath.minUsableTick(60));
        assertEq(hi, TickMath.maxUsableTick(60));
        assertEq(lo, -887220);
        assertEq(hi, 887220);
        assertEq(lo % 60, 0);
        assertEq(hi % 60, 0);
    }

    function test_zeroPriceReverts() public {
        vm.expectRevert(V4PriceMath.InvalidPrice.selector);
        this.sqrtPriceExternal(address(1), address(2), 0);
    }

    function sqrtPriceExternal(address baseToken, address quoteAsset, uint256 quotePer1e18Base)
        external
        pure
        returns (uint160)
    {
        return V4PriceMath.sqrtPriceX96FromCurvePrice(baseToken, quoteAsset, quotePer1e18Base);
    }

    function testFuzz_orderingFlipsReciprocal(uint256 quotePer1e18Base) public pure {
        quotePer1e18Base = bound(quotePer1e18Base, 1e3, 1e30);
        address a = address(uint160(1));
        address b = address(uint160(2));
        uint160 pBase0 = V4PriceMath.sqrtPriceX96FromCurvePrice(a, b, quotePer1e18Base);
        uint160 pQuote0 = V4PriceMath.sqrtPriceX96FromCurvePrice(b, a, quotePer1e18Base);
        // sqrt(q/b) * sqrt(b/q) ≈ 2^96 (product of sqrt prices ≈ 2^192 / 2^96 = 2^96)
        uint256 product = uint256(pBase0) * uint256(pQuote0);
        assertApproxEqRel(product, uint256(1) << 192, 1e12);
    }
}
