// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice LOCAL FORK ONLY — PairFi V4 stack against the real Robinhood 4663 PoolManager.
///         Offline `forge test` must not compile/run this directory (see foundry.toml skip).

import {Test} from "forge-std/Test.sol";
import {stdStorage, StdStorage} from "forge-std/StdStorage.sol";
import {console2} from "forge-std/console2.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {HookMiner} from "v4-periphery/test/shared/HookMiner.sol";
import {LiquidityAmounts} from "@uniswap/v4-periphery/src/libraries/LiquidityAmounts.sol";

import {ProtocolAccessManager} from "../src/security/ProtocolAccessManager.sol";
import {EmergencyManager} from "../src/security/EmergencyManager.sol";
import {AssetRegistry} from "../src/core/AssetRegistry.sol";
import {PairRegistry} from "../src/core/PairRegistry.sol";
import {PairFiFactory} from "../src/core/PairFiFactory.sol";
import {TokenFactory} from "../src/tokens/TokenFactory.sol";
import {BondingCurve} from "../src/bonding/BondingCurve.sol";
import {BondingCurveFactory} from "../src/bonding/BondingCurveFactory.sol";
import {FeeManager} from "../src/fees/FeeManager.sol";
import {TreasuryManager} from "../src/fees/TreasuryManager.sol";
import {OracleAdapter} from "../src/oracle/OracleAdapter.sol";
import {IAssetRegistry} from "../src/interfaces/IAssetRegistry.sol";
import {IPairRegistry} from "../src/interfaces/IPairRegistry.sol";
import {IBondingCurve} from "../src/interfaces/IBondingCurve.sol";
import {IGraduationLocker} from "../src/interfaces/IGraduationLocker.sol";
import {PairFiGraduationHook} from "../src/v4/PairFiGraduationHook.sol";
import {GraduationLocker} from "../src/v4/GraduationLocker.sol";
import {V4LiquidityManager} from "../src/v4/V4LiquidityManager.sol";
import {MockAggregatorV3} from "../src/mocks/MockAggregatorV3.sol";
import {DeployGuards} from "../src/deploy/DeployGuards.sol";

import {
    ForkDonateRouter,
    ForkLiquidityAttacker,
    ForkLiquidityRouter,
    ForkSwapRouter
} from "./ForkV4Routers.sol";

interface ICanonicalWeth is IERC20 {
    function deposit() external payable;
    function withdraw(uint256 wad) external;
}

interface IStateView {
    function poolManager() external view returns (address);
    function getSlot0(PoolId poolId) external view returns (uint160, int24, uint24, uint24);
}

abstract contract Robinhood4663ForkBase is Test {
    using StateLibrary for IPoolManager;
    using stdStorage for StdStorage;

    /// @dev Pinned Robinhood Mainnet 4663 block used by every fork test in this suite.
    uint256 internal constant FORK_BLOCK = 61_429_842;
    uint256 internal constant FORK_BLOCK_TIMESTAMP = 1_789_249_078;

    address internal constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    IPoolManager internal constant POOL_MANAGER = IPoolManager(0x8366a39CC670B4001A1121B8F6A443A643e40951);
    address internal constant STATE_VIEW = 0xF3334192D15450CdD385c8B70e03f9A6bD9E673b;
    address internal constant V4_QUOTER = 0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94;
    address internal constant POSITION_MANAGER = 0x58daec3116aae6D93017bAAea7749052E8a04fA7;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    uint160 internal constant HOOK_FLAGS = uint160(Hooks.BEFORE_INITIALIZE_FLAG | Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG);
    uint24 internal constant FEE = 3000;
    int24 internal constant TICK_SPACING = 60;
    uint256 internal constant TOTAL_SUPPLY = 1_000_000_000 ether;
    uint256 internal constant GRADUATION_USD = 100 ether; // $100 test-only factory config
    uint16 internal constant VIRTUAL_QUOTE_BPS = 2_500;
    int256 internal constant WETH_TEST_FEED = 3200e8; // LOCAL TEST ORACLE
    int256 internal constant USDG_TEST_FEED = 1e8; // LOCAL TEST ORACLE

    address internal admin = makeAddr("admin");
    address internal assetManager = makeAddr("assetManager");
    address internal riskManager = makeAddr("riskManager");
    address internal feeAdmin = makeAddr("feeAdmin");
    address internal treasuryAdmin = makeAddr("treasuryAdmin");
    address internal emergency = makeAddr("emergency");
    address internal creator = makeAddr("creator");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal stranger = makeAddr("stranger");

    ProtocolAccessManager internal access;
    EmergencyManager internal emergencyManager;
    AssetRegistry internal assetRegistry;
    PairRegistry internal pairRegistry;
    FeeManager internal feeManager;
    TreasuryManager internal treasury;
    OracleAdapter internal oracle;
    TokenFactory internal tokenFactory;
    BondingCurveFactory internal curveFactory;
    PairFiFactory internal factory;
    PairFiGraduationHook internal hook;
    GraduationLocker internal locker;
    V4LiquidityManager internal v4lm;
    MockAggregatorV3 internal wethFeed;
    MockAggregatorV3 internal usdgFeed;
    ForkLiquidityAttacker internal attacker;
    ForkLiquidityRouter internal lpRouter;
    ForkDonateRouter internal donateRouter;
    ForkSwapRouter internal swapRouter;

    bytes32 internal hookSalt;
    string internal usdgFundingMethod;
    bool internal wethWrappedFromAnvilEth;

    function setUp() public virtual {
        _selectForkOrRevert();
        _assertCanonicalContracts();
        _deployPairFiStack();
        _registerRealQuotes();
        _fundLocalAccounts();
        _deployRouters();
    }

    function _selectForkOrRevert() internal {
        string memory rpc = vm.envOr("ROBINHOOD_MAINNET_RPC", string(""));
        if (bytes(rpc).length == 0) {
            revert(
                "Robinhood 4663 fork tests require ROBINHOOD_MAINNET_RPC. They do not fall back to a mock PoolManager. Hold block 61429842 in Anvil, then: ROBINHOOD_MAINNET_RPC=<rpc> FOUNDRY_PROFILE=fork forge test -vvv"
            );
        }
        // 0 = use the RPC head (local Anvil already holding 4663 state). Do not rewind an Anvil
        // that is slightly past the pin; Anvil is not an archive node for its own history.
        uint256 pin = vm.envOr("ROBINHOOD_FORK_BLOCK", FORK_BLOCK);
        if (pin == 0) {
            vm.createSelectFork(rpc);
        } else {
            vm.createSelectFork(rpc, pin);
        }
        require(block.chainid == 4663, "fork chainId != 4663");
        require(address(POOL_MANAGER).code.length > 0, "real PoolManager has no code on fork");
        require(address(POOL_MANAGER) == DeployGuards.OFFICIAL_4663_POOL_MANAGER, "untrusted PoolManager");
        console2.log("requested fork pin", pin);
        console2.log("active fork block", block.number);
        console2.log("active fork timestamp", block.timestamp);
    }

    function _assertCanonicalContracts() internal view {
        require(WETH.code.length > 0, "WETH code missing");
        require(USDG.code.length > 0, "USDG code missing");
        require(keccak256(bytes(IERC20Metadata(WETH).name())) == keccak256("WETH"), "WETH name");
        require(keccak256(bytes(IERC20Metadata(WETH).symbol())) == keccak256("WETH"), "WETH symbol");
        require(IERC20Metadata(WETH).decimals() == 18, "WETH decimals");
        require(keccak256(bytes(IERC20Metadata(USDG).name())) == keccak256("Global Dollar"), "USDG name");
        require(keccak256(bytes(IERC20Metadata(USDG).symbol())) == keccak256("USDG"), "USDG symbol");
        require(IERC20Metadata(USDG).decimals() == 6, "USDG decimals");
        require(IStateView(STATE_VIEW).poolManager() == address(POOL_MANAGER), "StateView PoolManager mismatch");
    }

    function _deployPairFiStack() internal {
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

        wethFeed = new MockAggregatorV3(8, "LOCAL TEST ORACLE WETH/USD", WETH_TEST_FEED);
        usdgFeed = new MockAggregatorV3(8, "LOCAL TEST ORACLE USDG/USD", USDG_TEST_FEED);
        wethFeed.setAlwaysFresh(true);
        usdgFeed.setAlwaysFresh(true);

        address predictedLocker = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        bytes memory ctor = abi.encode(POOL_MANAGER, predictedLocker);
        (address hookAddr, bytes32 salt) =
            HookMiner.find(address(this), HOOK_FLAGS, type(PairFiGraduationHook).creationCode, ctor);
        hookSalt = salt;

        locker = new GraduationLocker(POOL_MANAGER, pairRegistry, hookAddr, FEE, TICK_SPACING);
        require(address(locker) == predictedLocker, "locker CREATE mismatch");

        hook = new PairFiGraduationHook{salt: salt}(POOL_MANAGER, address(locker));
        require(address(hook) == hookAddr, "hook CREATE2 mismatch");
        require(uint160(address(hook)) & Hooks.ALL_HOOK_MASK == HOOK_FLAGS, "hook flags != 0x2200");
        require(address(hook).code.length > 0, "hook runtime missing on fork");
        require(hook.poolManager() == POOL_MANAGER, "hook PoolManager mismatch");
        require(hook.initializer() == address(locker), "hook locker mismatch");

        vm.expectRevert(GraduationLocker.ZeroAddress.selector);
        locker.setLiquidityManager(address(0));

        vm.prank(alice);
        vm.expectRevert(GraduationLocker.OnlyDeployer.selector);
        locker.setLiquidityManager(address(1));

        v4lm = new V4LiquidityManager(
            address(access), address(pairRegistry), address(POOL_MANAGER), address(locker), address(hook), FEE, TICK_SPACING
        );
        locker.setLiquidityManager(address(v4lm));

        vm.expectRevert(GraduationLocker.ManagerAlreadySet.selector);
        locker.setLiquidityManager(address(v4lm));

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
                liquidityManager: address(uint160(0xDeaD)), // V2 unused; do not deploy MockUniswapV2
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

    function _registerRealQuotes() internal {
        vm.prank(assetManager);
        assetRegistry.addAsset(WETH, IAssetRegistry.AssetType.CRYPTO, "WETH", "WETH REAL TOKEN", address(wethFeed), IAssetRegistry.VerificationLevel.VERIFIED);
        vm.prank(riskManager);
        assetRegistry.approveAsset(WETH);

        vm.prank(assetManager);
        assetRegistry.addAsset(USDG, IAssetRegistry.AssetType.STABLECOIN, "USDG", "USDG REAL TOKEN", address(usdgFeed), IAssetRegistry.VerificationLevel.VERIFIED);
        vm.prank(riskManager);
        assetRegistry.approveAsset(USDG);
    }

    function _fundLocalAccounts() internal {
        vm.deal(alice, 10_000 ether);
        vm.deal(bob, 100 ether);
        vm.deal(creator, 10 ether);
        vm.deal(stranger, 10 ether);
        vm.deal(admin, 10 ether);

        uint256 wrap = 50 ether;
        uint256 ethBefore = alice.balance;
        vm.prank(alice);
        ICanonicalWeth(WETH).deposit{value: wrap}();
        require(alice.balance == ethBefore - wrap, "anvil ETH not consumed by WETH.deposit");
        require(ICanonicalWeth(WETH).balanceOf(alice) == wrap, "WETH deposit failed");
        wethWrappedFromAnvilEth = true;

        vm.startPrank(alice);
        ICanonicalWeth(WETH).approve(bob, 1 ether);
        require(ICanonicalWeth(WETH).transfer(bob, 0.25 ether));
        vm.stopPrank();
        vm.prank(bob);
        require(ICanonicalWeth(WETH).transferFrom(alice, bob, 0.25 ether));
        require(ICanonicalWeth(WETH).balanceOf(bob) == 0.5 ether, "WETH transfer/transferFrom");

        _fundUsdg(alice, 1_000_000e6);
        _fundUsdg(bob, 10_000e6);
    }

    function _fundUsdg(address to, uint256 amount) internal {
        uint256 beforeBal = IERC20(USDG).balanceOf(to);
        stdstore.target(USDG).sig(IERC20.balanceOf.selector).with_key(to).checked_write(beforeBal + amount);
        require(IERC20(USDG).balanceOf(to) == beforeBal + amount, "USDG storage inject failed");
        usdgFundingMethod =
            "USDG balance was injected on the local fork; real USDG acquisition was not tested.";
    }

    function _deployRouters() internal {
        attacker = new ForkLiquidityAttacker(POOL_MANAGER);
        lpRouter = new ForkLiquidityRouter(POOL_MANAGER);
        donateRouter = new ForkDonateRouter(POOL_MANAGER);
        swapRouter = new ForkSwapRouter(POOL_MANAGER);
    }

    function _launch(address who, string memory name, string memory symbol, address quote)
        internal
        returns (bytes32 pairId, address token, BondingCurve curve)
    {
        vm.prank(who);
        (bytes32 id, address t, address c) = factory.launch(
            PairFiFactory.LaunchParams({name: name, symbol: symbol, quoteAsset: quote, metadataURI: "pairfi://fork/1"})
        );
        return (id, t, BondingCurve(c));
    }

    function _buy(BondingCurve curve, address who, uint256 quoteIn) internal returns (uint256 out) {
        vm.startPrank(who);
        IERC20(curve.quoteAsset()).approve(address(curve), type(uint256).max);
        out = curve.buy(quoteIn, 0, block.timestamp + 1);
        vm.stopPrank();
    }

    function _reachGraduation(BondingCurve curve, address who) internal {
        address quote = curve.quoteAsset();
        uint256 huge = IERC20(quote).balanceOf(who) / 2;
        if (huge == 0) huge = curve.graduationTarget() * 4;
        _buy(curve, who, huge);
        require(uint8(curve.state()) == uint8(IBondingCurve.CurveState.GRADUATING), "not GRADUATING");
    }

    /// @dev Independent of PairFi `V4PriceMath`. floor(sqrt(amount1Raw/amount0Raw) * 2^96)
    function independentSqrtPriceX96(uint256 amount1Raw, uint256 amount0Raw) internal pure returns (uint160) {
        uint256 ratioX192 = Math.mulDiv(amount1Raw, uint256(1) << 192, amount0Raw);
        return uint160(Math.sqrt(ratioX192));
    }

    function independentSqrtFromCurve(address baseToken, address quoteAsset, uint256 quotePer1e18Base)
        internal
        pure
        returns (uint160)
    {
        if (baseToken < quoteAsset) return independentSqrtPriceX96(quotePer1e18Base, 1e18);
        return independentSqrtPriceX96(1e18, quotePer1e18Base);
    }

    function _slot0(bytes32 poolId)
        internal
        view
        returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)
    {
        return POOL_MANAGER.getSlot0(PoolId.wrap(poolId));
    }

    function _ownedLiquidity(bytes32 poolId, address owner, int24 tickLower, int24 tickUpper, bytes32 salt)
        internal
        view
        returns (uint128)
    {
        (uint128 owned,,) = POOL_MANAGER.getPositionInfo(PoolId.wrap(poolId), owner, tickLower, tickUpper, salt);
        return owned;
    }

    function _logLocal(string memory label, address addr) internal pure {
        console2.log(string.concat(label, " LOCAL FORK ONLY"), addr);
    }
}
