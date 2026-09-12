// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {BaseTest} from "./BaseTest.t.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";

/// @dev LEGACY / TESTNET V2 mock invariants. Random buy/sell/graduate sequences from multiple actors.
contract CurveHandler {
    BondingCurve public curve;
    MockERC20 public quote;
    IERC20 public base;
    address[] public actors;

    uint256 public ghostQuoteIn;
    uint256 public ghostQuoteOut;
    uint256 public graduations;

    constructor(BondingCurve c, MockERC20 q, address[] memory a) {
        curve = c;
        quote = q;
        base = IERC20(c.baseToken());
        actors = a;
        for (uint256 i = 0; i < a.length; i++) {
            q.mint(a[i], type(uint128).max);
        }
    }

    function buy(uint256 actorSeed, uint256 amount) external {
        address actor = actors[actorSeed % actors.length];
        amount = bound(amount, 1, curve.graduationTarget() / 5);
        (uint256 out, uint256 used,) = curve.quoteBuy(amount);
        if (out == 0 || curve.state() != IBondingCurve.CurveState.ACTIVE) return;
        vm_prank(actor);
        quote.approve(address(curve), used);
        vm_prank(actor);
        try curve.buy(amount, 0, block.timestamp + 1) {
            ghostQuoteIn += used;
        } catch {}
    }

    function sell(uint256 actorSeed, uint256 fraction) external {
        address actor = actors[actorSeed % actors.length];
        uint256 bal = base.balanceOf(actor);
        if (bal == 0 || curve.state() != IBondingCurve.CurveState.ACTIVE) return;
        uint256 amt = (bal * bound(fraction, 1, 10_000)) / 10_000;
        if (amt == 0) return;
        vm_prank(actor);
        base.approve(address(curve), amt);
        vm_prank(actor);
        try curve.sell(amt, 0, block.timestamp + 1) returns (uint256 out) {
            ghostQuoteOut += out;
        } catch {}
    }

    function graduate() external {
        if (curve.state() != IBondingCurve.CurveState.GRADUATING) return;
        curve.graduate();
        graduations++;
    }

    function bound(uint256 x, uint256 min, uint256 max) internal pure returns (uint256) {
        if (max <= min) return min;
        return min + (x % (max - min + 1));
    }

    // minimal prank helper through the cheatcode address
    function vm_prank(address who) internal {
        (bool ok,) =
            address(uint160(uint256(keccak256("hevm cheat code")))).call(abi.encodeWithSignature("prank(address)", who));
        require(ok);
    }
}

contract InvariantTest is BaseTest {
    BondingCurve internal curve;
    address internal token;
    CurveHandler internal handler;

    function setUp() public override {
        super.setUp();
        (, token, curve) = _launch(creator, "AI Dog", "AIDOG", address(nvda));
        address[] memory actors = new address[](3);
        actors[0] = makeAddr("actor0");
        actors[1] = makeAddr("actor1");
        actors[2] = makeAddr("actor2");
        handler = new CurveHandler(curve, nvda, actors);
        targetContract(address(handler));
    }

    /// Curve always holds enough quote to cover reserves plus accrued fees.
    function invariant_quoteSolvency() public view {
        uint256 held = nvda.balanceOf(address(curve));
        assertGe(
            held,
            curve.realQuoteReserve() + curve.creatorFeesAccrued() + curve.protocolFeesAccrued()
                + curve.graduationDustQuote()
        );
    }

    /// Tokens held by the curve equal total supply minus tokens sold, until graduation moves them to the AMM.
    function invariant_tokenConservation() public view {
        if (curve.state() == IBondingCurve.CurveState.GRADUATED) {
            assertEq(IERC20(token).balanceOf(address(curve)), 0);
        } else {
            assertEq(IERC20(token).balanceOf(address(curve)), TOTAL_SUPPLY - curve.tokensSold());
        }
    }

    /// Curve never sells more than curveSupply.
    function invariant_supplyCap() public view {
        assertLe(curve.tokensSold(), curve.curveSupply());
    }

    /// Graduation happens at most once, and a graduated curve has migrated everything.
    function invariant_singleGraduation() public view {
        assertLe(handler.graduations(), 1);
        if (handler.graduations() == 1) {
            assertEq(uint8(curve.state()), uint8(IBondingCurve.CurveState.GRADUATED));
            assertEq(curve.realQuoteReserve(), 0);
            assertTrue(curve.ammPool() != address(0));
        }
    }

    /// Traders as a group can never extract more quote than they put in.
    function invariant_noValueCreation() public view {
        assertLe(handler.ghostQuoteOut(), handler.ghostQuoteIn());
    }
}
