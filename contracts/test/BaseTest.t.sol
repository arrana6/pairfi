// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ProtocolAccessManager} from "../src/security/ProtocolAccessManager.sol";
import {EmergencyManager} from "../src/security/EmergencyManager.sol";
import {AssetRegistry} from "../src/core/AssetRegistry.sol";
import {PairRegistry} from "../src/core/PairRegistry.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {TokenFactory} from "../src/tokens/TokenFactory.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {BondingCurveFactory} from "../src/bonding/BondingCurveFactory.sol";
import {LiquidityManager} from "../src/liquidity/LiquidityManager.sol";
import {FeeManager} from "../src/fees/FeeManager.sol";
import {TreasuryManager} from "../src/fees/TreasuryManager.sol";
import {OracleAdapter} from "../src/oracle/OracleAdapter.sol";
import {IAssetRegistry} from "../src/interfaces/IAssetRegistry.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockAggregatorV3} from "../src/mocks/MockAggregatorV3.sol";
import {MockUniswapV2Factory, MockUniswapV2Router} from "../src/mocks/MockUniswapV2.sol";

abstract contract BaseTest is Test {
    address internal admin = makeAddr("admin");
    address internal assetManager = makeAddr("assetManager");
    address internal riskManager = makeAddr("riskManager");
    address internal feeAdmin = makeAddr("feeAdmin");
    address internal treasuryAdmin = makeAddr("treasuryAdmin");
    address internal emergency = makeAddr("emergency");
    address internal creator = makeAddr("creator");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    ProtocolAccessManager internal access;
    EmergencyManager internal emergencyManager;
    AssetRegistry internal assetRegistry;
    PairRegistry internal pairRegistry;
    FeeManager internal feeManager;
    TreasuryManager internal treasury;
    OracleAdapter internal oracle;
    TokenFactory internal tokenFactory;
    BondingCurveFactory internal curveFactory;
    LiquidityManager internal liquidityManager;
    PairFiFactory internal factory;
    MockUniswapV2Factory internal uniFactory;
    MockUniswapV2Router internal uniRouter;

    MockERC20 internal nvda; // 18 decimals
    MockERC20 internal usdg; // 6 decimals
    MockAggregatorV3 internal nvdaFeed;
    MockAggregatorV3 internal usdgFeed;

    uint256 internal constant TOTAL_SUPPLY = 1_000_000_000 ether;
    uint256 internal constant GRADUATION_USD = 100_000 ether;
    uint16 internal constant VIRTUAL_QUOTE_BPS = 2_500;

    function setUp() public virtual {
        vm.warp(1_700_000_000);

        access = new ProtocolAccessManager(admin);
        vm.startPrank(admin);
        access.grantRole(access.ASSET_MANAGER_ROLE(), assetManager);
        access.grantRole(access.RISK_MANAGER_ROLE(), riskManager);
        access.grantRole(access.FEE_MANAGER_ROLE(), feeAdmin);
        access.grantRole(access.TREASURY_MANAGER_ROLE(), treasuryAdmin);
        access.grantRole(access.EMERGENCY_ROLE(), emergency);
        vm.stopPrank();

        emergencyManager = new EmergencyManager(address(access));
        assetRegistry = new AssetRegistry(address(access), address(emergencyManager));
        pairRegistry = new PairRegistry(address(access));
        feeManager = new FeeManager(address(access), 50, 50, 0, 0);
        treasury = new TreasuryManager(address(access));
        oracle = new OracleAdapter(address(access), address(assetRegistry), 1 days);
        tokenFactory = new TokenFactory(address(access));
        curveFactory = new BondingCurveFactory(address(access));

        uniFactory = new MockUniswapV2Factory();
        uniRouter = new MockUniswapV2Router(address(uniFactory));
        liquidityManager =
            new LiquidityManager(address(access), address(pairRegistry), address(uniRouter), address(treasury));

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
                v4LiquidityManager: address(0),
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

        nvda = new MockERC20("NVDA Stock Token (test)", "TNVDA", 18);
        usdg = new MockERC20("USDG (test)", "TUSDG", 6);
        nvdaFeed = new MockAggregatorV3(8, "NVDA / USD", 180e8);
        usdgFeed = new MockAggregatorV3(8, "USDG / USD", 1e8);

        _registerAndApprove(address(nvda), IAssetRegistry.AssetType.STOCK_TOKEN, "TNVDA", address(nvdaFeed));
        _registerAndApprove(address(usdg), IAssetRegistry.AssetType.STABLECOIN, "TUSDG", address(usdgFeed));

        nvda.mint(alice, 10_000_000 ether);
        nvda.mint(bob, 10_000_000 ether);
        usdg.mint(alice, 10_000_000e6);
    }

    function _registerAndApprove(address token, IAssetRegistry.AssetType t, string memory sym, address feed) internal {
        vm.prank(assetManager);
        assetRegistry.addAsset(token, t, sym, sym, feed, IAssetRegistry.VerificationLevel.VERIFIED);
        vm.prank(riskManager);
        assetRegistry.approveAsset(token);
    }

    function _launch(address who, string memory name, string memory symbol, address quote)
        internal
        returns (bytes32 pairId, address token, BondingCurve curve)
    {
        vm.prank(who);
        (bytes32 id, address t, address c) = factory.launch(
            PairFiFactory.LaunchParams({name: name, symbol: symbol, quoteAsset: quote, metadataURI: "pairfi://meta/1"})
        );
        return (id, t, BondingCurve(c));
    }

    function _buy(BondingCurve curve, address who, uint256 quoteIn) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(curve.quoteAsset()).approve(address(curve), type(uint256).max);
        out = curve.buy(quoteIn, 0, block.timestamp + 1);
        vm.stopPrank();
    }

    function _sell(BondingCurve curve, address who, uint256 tokensIn) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(curve.baseToken()).approve(address(curve), type(uint256).max);
        out = curve.sell(tokensIn, 0, block.timestamp + 1);
        vm.stopPrank();
    }

    function _graduateCurve(BondingCurve curve) internal {
        address quote = curve.quoteAsset();
        uint256 bal = IERC20(quote).balanceOf(alice);
        _buy(curve, alice, bal);
        curve.graduate();
    }
}
