// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";

import {GraduationLocker} from "../../src/v4/GraduationLocker.sol";
import {IGraduationLocker} from "../../src/interfaces/IGraduationLocker.sol";
import {IPairRegistry} from "../../src/interfaces/IPairRegistry.sol";
import {V4PriceMath} from "../../src/v4/V4PriceMath.sol";
import {MockERC20} from "../../src/mocks/MockERC20.sol";
import {V4GraduationBase} from "./V4GraduationBase.t.sol";

contract LockerDustHarness is GraduationLocker {
    constructor(IPoolManager pm, IPairRegistry registry, address hook_, uint24 fee_, int24 spacing)
        GraduationLocker(pm, registry, hook_, fee_, spacing)
    {}

    function exposedRefund(bytes32 pairId, address token, uint256 provided, uint256 used, address refundTo) external {
        _refundOrRevert(pairId, token, provided, used, refundTo);
    }
}

contract GraduationLockerHardeningTest is V4GraduationBase {
    function test_setLiquidityManager_authorizedOnce() public {
        GraduationLocker local = _newLocker();
        local.setLiquidityManager(address(v4lm));
        assertEq(local.liquidityManager(), address(v4lm));
    }

    function test_setLiquidityManager_randomCannot() public {
        GraduationLocker local = _newLocker();
        vm.prank(alice);
        vm.expectRevert(GraduationLocker.OnlyDeployer.selector);
        local.setLiquidityManager(alice);
    }

    function test_setLiquidityManager_noFrontRun() public {
        GraduationLocker local = _newLocker();
        vm.prank(alice);
        vm.expectRevert(GraduationLocker.OnlyDeployer.selector);
        local.setLiquidityManager(alice);
        local.setLiquidityManager(address(v4lm));
        assertEq(local.liquidityManager(), address(v4lm));
    }

    function test_setLiquidityManager_zeroRejected() public {
        GraduationLocker local = _newLocker();
        vm.expectRevert(GraduationLocker.ZeroAddress.selector);
        local.setLiquidityManager(address(0));
    }

    function test_setLiquidityManager_secondSetRejected() public {
        GraduationLocker local = _newLocker();
        local.setLiquidityManager(address(v4lm));
        vm.expectRevert(GraduationLocker.ManagerAlreadySet.selector);
        local.setLiquidityManager(address(this));
    }

    function test_setLiquidityManager_wrongFirstIsIrreversible() public {
        GraduationLocker local = _newLocker();
        local.setLiquidityManager(alice);
        vm.expectRevert(GraduationLocker.ManagerAlreadySet.selector);
        local.setLiquidityManager(address(v4lm));
        assertEq(local.liquidityManager(), alice);
    }

    function test_locker_cannotDecreaseLiquidity() public {
        GraduationLocker local = _newLocker();
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        local.decreaseLiquidity(bytes32(uint256(1)), 1);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        local.withdrawPrincipal(alice, 1);
        vm.expectRevert(GraduationLocker.NoPrincipalWithdrawal.selector);
        local.transferPositionNft(address(1), alice, 1);
    }

    function test_locker_bindsPoolKeyToPairData_rejectsUnrelatedKey() public {
        (bytes32 id, address token, ) = _launch(creator, "Bind", "BIND", address(nvda));
        IPairRegistry.Pair memory pair = pairRegistry.getPair(id);
        PoolKey memory intended = locker.derivePoolKey(pair.baseToken, pair.quoteAsset);
        assertEq(Currency.unwrap(intended.currency0), token < address(nvda) ? token : address(nvda));
        assertEq(Currency.unwrap(intended.currency1), token < address(nvda) ? address(nvda) : token);
        assertEq(intended.fee, locker.fee());
        assertEq(intended.tickSpacing, locker.tickSpacing());
        assertEq(address(intended.hooks), locker.hook());

        PoolKey memory unrelated = PoolKey({
            currency0: intended.currency0,
            currency1: intended.currency1,
            fee: 500,
            tickSpacing: 10,
            hooks: IHooks(address(uint160(0x1234)))
        });
        assertTrue(PoolId.unwrap(PoolIdLibrary.toId(intended)) != PoolId.unwrap(PoolIdLibrary.toId(unrelated)));

        IGraduationLocker.LockParams memory params = IGraduationLocker.LockParams({
            pairId: id,
            baseToken: token,
            quoteAsset: address(nvda),
            quotePer1e18Base: 1 ether,
            baseAmount: 1 ether,
            quoteAmount: 1 ether,
            refundTo: address(this)
        });
        vm.prank(address(poolManager));
        vm.expectRevert(GraduationLocker.UnrelatedPoolKey.selector);
        locker.unlockCallback(abi.encode(params, unrelated, uint160(1)));
    }

    function test_lock_zeroCurvePriceRevertsInvalidPrice() public {
        (bytes32 id, address token, ) = _launch(creator, "ZeroPx", "ZPX", address(nvda));
        GraduationLocker local = _newLocker();
        local.setLiquidityManager(address(this));
        deal(token, address(local), 1 ether);
        nvda.mint(address(local), 1 ether);
        vm.expectRevert(V4PriceMath.InvalidPrice.selector);
        local.lockGraduation(
            IGraduationLocker.LockParams({
                pairId: id,
                baseToken: token,
                quoteAsset: address(nvda),
                quotePer1e18Base: 0,
                baseAmount: 1 ether,
                quoteAmount: 1 ether,
                refundTo: address(this)
            })
        );
    }

    function test_dust_18dec_belowExactlyAboveBound() public {
        LockerDustHarness h = _harness();
        MockERC20 t = new MockERC20("A", "A", 18);
        uint256 cap = h.maxDust(address(t));
        assertEq(cap, h.DUST_ABS_HIGH_DEC());
        assertEq(cap, 100_000_000);

        uint256 provided = cap * 2;
        t.mint(address(h), provided + cap + 10);
        h.exposedRefund(bytes32(uint256(1)), address(t), provided, provided - (cap - 1), address(this));
        assertEq(t.balanceOf(address(this)), cap - 1);

        t.mint(address(h), cap);
        h.exposedRefund(bytes32(uint256(2)), address(t), cap, 0, address(this));
        assertEq(t.balanceOf(address(this)), (cap - 1) + cap);

        t.mint(address(h), cap + 1);
        vm.expectRevert(
            abi.encodeWithSelector(GraduationLocker.GraduationLeftover.selector, address(t), cap + 1, cap)
        );
        h.exposedRefund(bytes32(uint256(3)), address(t), cap + 1, 0, address(this));
    }

    function test_dust_6dec_belowExactlyAboveBound() public {
        LockerDustHarness h = _harness();
        MockERC20 t = new MockERC20("U", "U", 6);
        uint256 cap = h.maxDust(address(t));
        assertEq(cap, h.DUST_ABS_LOW_DEC());
        assertEq(cap, 1_000);

        t.mint(address(h), cap + 10);
        h.exposedRefund(bytes32(uint256(1)), address(t), 10_000, 10_000 - (cap - 1), address(this));
        assertEq(t.balanceOf(address(this)), cap - 1);

        t.mint(address(h), cap);
        h.exposedRefund(bytes32(uint256(2)), address(t), cap, 0, address(this));
        assertEq(t.balanceOf(address(this)), (cap - 1) + cap);

        t.mint(address(h), cap + 1);
        vm.expectRevert(
            abi.encodeWithSelector(GraduationLocker.GraduationLeftover.selector, address(t), cap + 1, cap)
        );
        h.exposedRefund(bytes32(uint256(3)), address(t), cap + 1, 0, address(this));
    }

    function _newLocker() internal returns (GraduationLocker local) {
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        address hookAddr = address((uint160(uint256(keccak256(abi.encode(nextPositionSalt())))) << 14) | flags);
        local = new GraduationLocker(IPoolManager(address(poolManager)), pairRegistry, hookAddr, 3000, 60);
    }

    uint256 internal _saltNonce;

    function nextPositionSalt() internal returns (uint256 n) {
        n = ++_saltNonce;
    }

    function _harness() internal returns (LockerDustHarness h) {
        uint160 flags = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
        address hookAddr = address((uint160(0xFEED) << 14) | flags);
        h = new LockerDustHarness(IPoolManager(address(poolManager)), pairRegistry, hookAddr, 3000, 60);
    }
}
