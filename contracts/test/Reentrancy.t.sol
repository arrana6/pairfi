// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseTest} from "./BaseTest.t.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {IAssetRegistry} from "../src/interfaces/IAssetRegistry.sol";
import {MockAggregatorV3} from "../src/mocks/MockAggregatorV3.sol";

/// @dev A malicious quote asset that re-enters the curve on transfer.
contract ReentrantQuote is ERC20 {
    BondingCurve public target;
    bool public attacking;
    bytes public lastRevert;

    constructor() ERC20("Evil", "EVIL") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setTarget(BondingCurve t) external {
        target = t;
    }

    function arm() external {
        attacking = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (attacking && address(target) != address(0)) {
            attacking = false;
            // try to re-enter while the curve is mid-trade
            (bool ok, bytes memory data) =
                address(target).call(abi.encodeWithSelector(BondingCurve.buy.selector, 1 ether, 0, block.timestamp + 1));
            if (!ok) lastRevert = data;
            else lastRevert = "";
        }
    }
}

contract ReentrancyTest is BaseTest {
    ReentrantQuote internal evil;
    BondingCurve internal curve;

    function setUp() public override {
        super.setUp();
        evil = new ReentrantQuote();
        MockAggregatorV3 feed = new MockAggregatorV3(8, "EVIL / USD", 1e8);
        _registerAndApprove(address(evil), IAssetRegistry.AssetType.CRYPTO, "EVIL", address(feed));
        (,, curve) = _launch(creator, "Victim", "VICTIM", address(evil));
        evil.setTarget(curve);
        evil.mint(alice, 1_000_000 ether);
    }

    function test_reentrantBuyIsBlocked() public {
        vm.startPrank(alice);
        evil.approve(address(curve), type(uint256).max);
        evil.arm();
        curve.buy(10 ether, 0, block.timestamp + 1);
        vm.stopPrank();

        bytes memory rev = evil.lastRevert();
        assertEq(bytes4(rev), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }

    function test_reentrantSellIsBlocked() public {
        uint256 out = _buy(curve, alice, 10 ether);
        vm.startPrank(alice);
        IERC20(curve.baseToken()).approve(address(curve), type(uint256).max);
        evil.arm();
        curve.sell(out, 0, block.timestamp + 1);
        vm.stopPrank();
        bytes memory rev = evil.lastRevert();
        assertEq(bytes4(rev), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }
}
