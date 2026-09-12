// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IPairRegistry} from "../interfaces/IPairRegistry.sol";
import {IBondingCurve} from "../interfaces/IBondingCurve.sol";
import {IFeeManager} from "../interfaces/IFeeManager.sol";
import {IEmergencyManager} from "../interfaces/IEmergencyManager.sol";
import {IOracleAdapter} from "../interfaces/IOracleAdapter.sol";
import {TokenFactory} from "../tokens/TokenFactory.sol";
import {BondingCurveFactory} from "../bonding/BondingCurveFactory.sol";

interface BondingCurveView {
    function virtualQuote0() external view returns (uint256);
    function virtualToken0() external view returns (uint256);
}

/// @title PairFiFactory
/// @notice Launch orchestrator: token creation → quote validation → bonding-curve deployment → pair registration.
///
///         Launch → choose a verified quote asset → create a market. The creator only picks token metadata and a
///         quote asset; the "Standard Launch" curve configuration is protocol-owned so creators cannot set
///         misleading parameters.
contract PairFiFactory is ProtocolControlled, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct LaunchParams {
        string name;
        string symbol;
        address quoteAsset;
        string metadataURI;
    }

    /// @param totalSupply         total token supply minted for every launch (18 decimals)
    /// @param graduationTargetUsd USD value (1e18) of quote asset the curve collects before graduating
    /// @param virtualQuoteBps     initial virtual quote reserve as a fraction (bps) of the graduation target;
    ///                            lower values mean a steeper curve
    struct LaunchConfig {
        uint256 totalSupply;
        uint256 graduationTargetUsd;
        uint16 virtualQuoteBps;
    }

    IAssetRegistry public immutable assetRegistry;
    IPairRegistry public immutable pairRegistry;
    IFeeManager public immutable feeManager;
    IEmergencyManager public immutable emergencyManager;
    IOracleAdapter public immutable oracleAdapter;
    TokenFactory public immutable tokenFactory;
    address public immutable liquidityManager;
    address public immutable v4LiquidityManager;
    address public immutable treasury;

    BondingCurveFactory public curveFactory;
    LaunchConfig public launchConfig;

    event PairCreated(
        bytes32 indexed pairId,
        address indexed baseToken,
        address indexed quoteAsset,
        address bondingCurve,
        address creator,
        string metadataURI
    );
    event CurveParameters(
        bytes32 indexed pairId,
        uint256 totalSupply,
        uint256 curveSupply,
        uint256 virtualQuote0,
        uint256 virtualToken0,
        uint256 graduationTarget
    );
    event LaunchConfigUpdated(LaunchConfig config);
    event CurveFactoryUpdated(address indexed previous, address indexed current);

    error LaunchesPaused();
    error QuoteAssetNotActive(address quoteAsset);
    error QuoteOracleUnavailable(address quoteAsset);
    error IncorrectLaunchFee(uint256 expected, uint256 provided);
    error InvalidConfig();
    error LaunchFeeTransferFailed();

    struct Deps {
        address accessManager;
        address assetRegistry;
        address pairRegistry;
        address feeManager;
        address emergencyManager;
        address oracleAdapter;
        address tokenFactory;
        address curveFactory;
        address liquidityManager;
        address v4LiquidityManager;
        address treasury;
    }

    constructor(Deps memory d, LaunchConfig memory config) ProtocolControlled(d.accessManager) {
        if (
            d.assetRegistry == address(0) || d.pairRegistry == address(0) || d.feeManager == address(0)
                || d.emergencyManager == address(0) || d.oracleAdapter == address(0) || d.tokenFactory == address(0)
                || d.curveFactory == address(0) || d.liquidityManager == address(0) || d.treasury == address(0)
        ) revert ZeroAddress();
        // v4LiquidityManager may be address(0) only for explicit V2_LEGACY_TEST / unit-test paths.
        // Production-target deploys must fail-closed if V4 addresses are missing (see DeployGuards).
        assetRegistry = IAssetRegistry(d.assetRegistry);
        pairRegistry = IPairRegistry(d.pairRegistry);
        feeManager = IFeeManager(d.feeManager);
        emergencyManager = IEmergencyManager(d.emergencyManager);
        oracleAdapter = IOracleAdapter(d.oracleAdapter);
        tokenFactory = TokenFactory(d.tokenFactory);
        curveFactory = BondingCurveFactory(d.curveFactory);
        liquidityManager = d.liquidityManager;
        v4LiquidityManager = d.v4LiquidityManager;
        treasury = d.treasury;
        _setLaunchConfig(config);
    }

    // ---------------------------------------------------------------------
    // Governance
    // ---------------------------------------------------------------------

    function setLaunchConfig(LaunchConfig calldata config) external onlyRole(SUPER_ADMIN_ROLE) {
        _setLaunchConfig(config);
    }

    function setCurveFactory(address curveFactory_) external onlyRole(SUPER_ADMIN_ROLE) {
        if (curveFactory_ == address(0)) revert ZeroAddress();
        emit CurveFactoryUpdated(address(curveFactory), curveFactory_);
        curveFactory = BondingCurveFactory(curveFactory_);
    }

    // ---------------------------------------------------------------------
    // Launch
    // ---------------------------------------------------------------------

    function launch(LaunchParams calldata p)
        external
        payable
        nonReentrant
        returns (bytes32 pairId, address token, address curve)
    {
        if (emergencyManager.launchesPaused() || emergencyManager.assetRegistryPaused()) {
            revert LaunchesPaused();
        }
        if (!assetRegistry.isActiveQuote(p.quoteAsset)) revert QuoteAssetNotActive(p.quoteAsset);

        uint256 fee = feeManager.launchFee();
        if (msg.value != fee) revert IncorrectLaunchFee(fee, msg.value);

        token = tokenFactory.createToken(p.name, p.symbol, launchConfig.totalSupply, msg.sender, address(this));
        curve = _deployCurve(token, p.quoteAsset);

        IERC20(token).safeTransfer(curve, launchConfig.totalSupply);
        pairId = pairRegistry.registerPair(token, p.quoteAsset, curve, msg.sender);
        IBondingCurve(curve).initialize(pairId);

        if (fee > 0) {
            (bool ok,) = treasury.call{value: fee}("");
            if (!ok) revert LaunchFeeTransferFailed();
        }

        emit PairCreated(pairId, token, p.quoteAsset, curve, msg.sender, p.metadataURI);
        _emitCurveParameters(pairId, curve);
    }

    function _deployCurve(address token, address quoteAsset) internal returns (address curve) {
        (uint256 graduationTarget, uint256 virtualQuote0, uint256 virtualToken0, uint256 curveSupply) =
            previewCurve(quoteAsset);

        IBondingCurve.CurveInit memory init = IBondingCurve.CurveInit({
            factory: address(this),
            pairRegistry: address(pairRegistry),
            assetRegistry: address(assetRegistry),
            feeManager: address(feeManager),
            liquidityManager: liquidityManager,
            v4LiquidityManager: v4LiquidityManager,
            emergencyManager: address(emergencyManager),
            treasury: treasury,
            baseToken: token,
            quoteAsset: quoteAsset,
            creator: msg.sender,
            totalSupply: launchConfig.totalSupply,
            curveSupply: curveSupply,
            virtualQuote0: virtualQuote0,
            virtualToken0: virtualToken0,
            graduationTarget: graduationTarget
        });
        curve = curveFactory.createCurve(init);
    }

    function _emitCurveParameters(bytes32 pairId, address curve) internal {
        IBondingCurve c = IBondingCurve(curve);
        emit CurveParameters(
            pairId,
            launchConfig.totalSupply,
            c.curveSupply(),
            BondingCurveView(curve).virtualQuote0(),
            BondingCurveView(curve).virtualToken0(),
            c.graduationTarget()
        );
    }

    /// @notice Curve parameters a launch against `quoteAsset` would receive right now. Uses the oracle for
    ///         valuation only: the USD graduation target is converted into quote units at launch time.
    ///
    ///         Given Q (graduation target) and vQ0 (initial virtual quote), the curve sells S tokens where
    ///         S / (vT0 - S) = Q / vQ0, and the remainder L = total - S is paired with Q at graduation such that
    ///         the AMM opening price equals the final curve price:  L = vQ0 * S / (vQ0 + Q).
    function previewCurve(address quoteAsset)
        public
        view
        returns (uint256 graduationTarget, uint256 virtualQuote0, uint256 virtualToken0, uint256 curveSupply)
    {
        LaunchConfig memory cfg = launchConfig;
        if (!oracleAdapter.isHealthy(quoteAsset)) revert QuoteOracleUnavailable(quoteAsset);

        graduationTarget = oracleAdapter.quoteAmountForUsd(quoteAsset, cfg.graduationTargetUsd);
        if (graduationTarget == 0) revert QuoteOracleUnavailable(quoteAsset);

        virtualQuote0 = (graduationTarget * cfg.virtualQuoteBps) / 10_000;
        if (virtualQuote0 == 0) virtualQuote0 = 1;

        // S = total * (vQ0 + Q) / (2 vQ0 + Q)
        curveSupply =
            Math.mulDiv(cfg.totalSupply, virtualQuote0 + graduationTarget, 2 * virtualQuote0 + graduationTarget);
        // vT0 = S * (vQ0 + Q) / Q
        virtualToken0 = Math.mulDiv(curveSupply, virtualQuote0 + graduationTarget, graduationTarget);
    }

    function _setLaunchConfig(LaunchConfig memory config) internal {
        if (
            config.totalSupply < tokenFactory.MIN_SUPPLY() || config.totalSupply > tokenFactory.MAX_SUPPLY()
                || config.graduationTargetUsd == 0 || config.virtualQuoteBps == 0 || config.virtualQuoteBps > 10_000
        ) revert InvalidConfig();
        launchConfig = config;
        emit LaunchConfigUpdated(config);
    }
}
