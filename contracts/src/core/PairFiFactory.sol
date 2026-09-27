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
///         Primary launch is FREE (launchFee defaults to 0). The first pair is FREE. Additional pairs reuse the
///         existing token CA, require a creator-provided seed of already-issued tokens (no mint), and may charge
///         a configurable activation fee in the selected quote asset — 100% to TreasuryManager.
contract PairFiFactory is ProtocolControlled, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct LaunchParams {
        string name;
        string symbol;
        address quoteAsset;
        string metadataURI;
    }

    struct SecondaryLaunchParams {
        address baseToken;
        address quoteAsset;
        uint256 seedAmount;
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
    /// @notice Additional pairs require the primary market to be graduated. Super Admin can disable.
    bool public secondaryRequiresPrimaryGraduation = true;

    uint16 public constant BPS_DENOMINATOR = 10_000;
    /// @notice Secondary seed must be at least this many bps of live `totalSupply()`. Cannot be disabled.
    uint16 public constant MIN_SECONDARY_MIN_SEED_BPS = 1;
    /// @notice Super Admin cannot require more than 50% of supply as a secondary seed.
    uint16 public constant MAX_SECONDARY_MIN_SEED_BPS = 5_000;
    /// @notice Protocol floor: secondary graduation USD cannot be configured below $1,000.
    uint256 public constant MIN_SECONDARY_MIN_GRADUATION_USD = 1_000 ether;
    /// @notice Super Admin cannot set a secondary graduation floor above $1,000,000.
    uint256 public constant MAX_SECONDARY_MIN_GRADUATION_USD = 1_000_000 ether;

    /// @notice Testnet default: 5.00% of live totalSupply(). Super Admin may change within caps.
    uint16 public secondaryMinSeedBps = 500;
    /// @notice Testnet default: $5,000 USD (1e18). Super Admin may change within caps.
    uint256 public secondaryMinGraduationUsd = 5_000 ether;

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
    event SecondaryRequiresPrimaryGraduationSet(bool required, address indexed by);
    event SecondaryMinSeedBpsSet(uint16 previous, uint16 current, address indexed by);
    event SecondaryMinGraduationUsdSet(uint256 previous, uint256 current, address indexed by);
    event SecondaryPairActivated(
        bytes32 indexed pairId,
        address indexed baseToken,
        address indexed quoteAsset,
        address bondingCurve,
        address creator,
        address initiator,
        uint256 seedAmount,
        uint256 activationFee,
        address feeAsset
    );

    error LaunchesPaused();
    error QuoteAssetNotActive(address quoteAsset);
    error QuoteOracleUnavailable(address quoteAsset);
    error IncorrectLaunchFee(uint256 expected, uint256 provided);
    error InvalidConfig();
    error LaunchFeeTransferFailed();
    error NotPairFiToken(address token);
    error UnauthorizedSecondaryLaunch();
    error NoPrimaryPair(address token);
    error PrimaryNotGraduated(bytes32 pairId);
    error DuplicatePair(address baseToken, address quoteAsset);
    error SeedTooSmall(uint256 seed, uint256 minSeed);
    error SeedExceedsSupply(uint256 seed, uint256 supply);
    error GraduationTargetTooSmall(uint256 usd, uint256 minUsd);
    error SecondaryBootstrapInvalid(uint256 requested, uint256 bound);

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
        // Initial launch config is not checked against the secondary USD floor so local-fork /
        // test-only primary targets (e.g. $100) can still deploy. Super Admin cannot later set
        // launchConfig.graduationTargetUsd below secondaryMinGraduationUsd, or the reverse.
        _validateLaunchConfig(config);
        launchConfig = config;
        emit LaunchConfigUpdated(config);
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

    function setSecondaryRequiresPrimaryGraduation(bool required) external onlyRole(SUPER_ADMIN_ROLE) {
        secondaryRequiresPrimaryGraduation = required;
        emit SecondaryRequiresPrimaryGraduationSet(required, msg.sender);
    }

    function setSecondaryMinSeedBps(uint16 bps) external onlyRole(SUPER_ADMIN_ROLE) {
        if (bps < MIN_SECONDARY_MIN_SEED_BPS || bps > MAX_SECONDARY_MIN_SEED_BPS) {
            revert SecondaryBootstrapInvalid(
                bps, bps < MIN_SECONDARY_MIN_SEED_BPS ? MIN_SECONDARY_MIN_SEED_BPS : MAX_SECONDARY_MIN_SEED_BPS
            );
        }
        emit SecondaryMinSeedBpsSet(secondaryMinSeedBps, bps, msg.sender);
        secondaryMinSeedBps = bps;
    }

    function setSecondaryMinGraduationUsd(uint256 usd) external onlyRole(SUPER_ADMIN_ROLE) {
        _validateSecondaryMinGraduationUsd(usd, launchConfig.graduationTargetUsd);
        emit SecondaryMinGraduationUsdSet(secondaryMinGraduationUsd, usd, msg.sender);
        secondaryMinGraduationUsd = usd;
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
        curve = _deployCurve(token, p.quoteAsset, msg.sender, launchConfig.totalSupply, launchConfig.graduationTargetUsd);

        IERC20(token).safeTransfer(curve, launchConfig.totalSupply);
        pairId = pairRegistry.registerPair(token, p.quoteAsset, curve, msg.sender);
        IBondingCurve(curve).initialize(pairId);

        if (fee > 0) {
            (bool ok,) = treasury.call{value: fee}("");
            if (!ok) revert LaunchFeeTransferFailed();
        }

        emit PairCreated(pairId, token, p.quoteAsset, curve, msg.sender, p.metadataURI);
        _emitCurveParameters(pairId, curve, launchConfig.totalSupply);
    }

    /// @notice Open a second PairFi market for an existing token. Does not mint. Creator (or Asset Manager /
    ///         Super Admin) must seed the new curve with tokens they already hold. Activation fee, if any, is
    ///         charged in the selected quote asset and sent 100% to TreasuryManager.
    function launchSecondaryPair(SecondaryLaunchParams calldata p)
        external
        nonReentrant
        returns (bytes32 pairId, address curve)
    {
        if (emergencyManager.launchesPaused() || emergencyManager.assetRegistryPaused()) {
            revert LaunchesPaused();
        }
        if (!assetRegistry.isActiveQuote(p.quoteAsset)) revert QuoteAssetNotActive(p.quoteAsset);
        if (!tokenFactory.isPairFiToken(p.baseToken)) revert NotPairFiToken(p.baseToken);

        address tokenCreator = tokenFactory.creatorOf(p.baseToken);
        if (!_canLaunchSecondary(tokenCreator)) revert UnauthorizedSecondaryLaunch();

        uint256 supply = IERC20(p.baseToken).totalSupply();
        _assertSecondaryAllowed(p.baseToken, p.quoteAsset, p.seedAmount, supply);

        uint256 activationFee = quoteSecondaryActivationFee(p.quoteAsset);
        uint256 graduationUsd = _secondaryGraduationUsd(supply, p.seedAmount);

        IERC20(p.baseToken).safeTransferFrom(msg.sender, address(this), p.seedAmount);
        if (activationFee > 0) {
            IERC20(p.quoteAsset).safeTransferFrom(msg.sender, treasury, activationFee);
        }

        curve = _deployCurve(p.baseToken, p.quoteAsset, tokenCreator, p.seedAmount, graduationUsd);
        IERC20(p.baseToken).safeTransfer(curve, p.seedAmount);
        pairId = pairRegistry.registerPair(p.baseToken, p.quoteAsset, curve, tokenCreator);
        IBondingCurve(curve).initialize(pairId);
        _emitSecondaryActivated(pairId, p, curve, tokenCreator, activationFee);
    }

    function _assertSecondaryAllowed(address baseToken, address quoteAsset, uint256 seedAmount, uint256 supply)
        internal
        view
    {
        bytes32 primaryId = pairRegistry.primaryPairOf(baseToken);
        if (primaryId == bytes32(0)) revert NoPrimaryPair(baseToken);
        if (secondaryRequiresPrimaryGraduation && !_isGraduated(pairRegistry.getPair(primaryId))) {
            revert PrimaryNotGraduated(primaryId);
        }
        if (pairRegistry.pairIdFor(baseToken, quoteAsset) != bytes32(0)) {
            revert DuplicatePair(baseToken, quoteAsset);
        }
        _assertSecondarySeed(supply, seedAmount);
    }

    function _assertSecondarySeed(uint256 supply, uint256 seedAmount) internal view {
        uint256 minSeed = _minSecondarySeedAmount(supply);
        if (seedAmount < minSeed) revert SeedTooSmall(seedAmount, minSeed);
        if (seedAmount > supply) revert SeedExceedsSupply(seedAmount, supply);
        uint256 usd = _secondaryGraduationUsd(supply, seedAmount);
        if (usd < secondaryMinGraduationUsd) revert GraduationTargetTooSmall(usd, secondaryMinGraduationUsd);
    }

    function _emitSecondaryActivated(
        bytes32 pairId,
        SecondaryLaunchParams calldata p,
        address curve,
        address tokenCreator,
        uint256 activationFee
    ) internal {
        emit PairCreated(pairId, p.baseToken, p.quoteAsset, curve, tokenCreator, "");
        emit SecondaryPairActivated(
            pairId, p.baseToken, p.quoteAsset, curve, tokenCreator, msg.sender, p.seedAmount, activationFee, p.quoteAsset
        );
        _emitCurveParameters(pairId, curve, p.seedAmount);
    }

    function _deployCurve(
        address token,
        address quoteAsset,
        address curveCreator,
        uint256 supplyForCurve,
        uint256 graduationUsd
    ) internal returns (address curve) {
        (uint256 graduationTarget, uint256 virtualQuote0, uint256 virtualToken0, uint256 curveSupply) =
            _previewCurve(quoteAsset, supplyForCurve, graduationUsd);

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
            creator: curveCreator,
            totalSupply: supplyForCurve,
            curveSupply: curveSupply,
            virtualQuote0: virtualQuote0,
            virtualToken0: virtualToken0,
            graduationTarget: graduationTarget
        });
        curve = curveFactory.createCurve(init);
    }

    function _emitCurveParameters(bytes32 pairId, address curve, uint256 supplyForCurve) internal {
        IBondingCurve c = IBondingCurve(curve);
        emit CurveParameters(
            pairId,
            supplyForCurve,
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
        return _previewCurve(quoteAsset, launchConfig.totalSupply, launchConfig.graduationTargetUsd);
    }

    /// @notice Curve parameters a secondary launch with `seedAmount` of `baseToken` would receive against `quoteAsset`.
    ///         Uses the token's live `totalSupply()`, the same source as `launchSecondaryPair`.
    function previewCurveForSupply(address baseToken, address quoteAsset, uint256 seedAmount)
        public
        view
        returns (uint256 graduationTarget, uint256 virtualQuote0, uint256 virtualToken0, uint256 curveSupply)
    {
        uint256 supply = IERC20(baseToken).totalSupply();
        _assertSecondarySeed(supply, seedAmount);
        return _previewCurve(quoteAsset, seedAmount, _secondaryGraduationUsd(supply, seedAmount));
    }

    /// @notice Effective minimum seed: max(bps of live supply, seed needed for the USD graduation floor).
    function minSecondarySeedAmount(address baseToken) public view returns (uint256) {
        return _minSecondarySeedAmount(IERC20(baseToken).totalSupply());
    }

    /// @notice USD graduation target (1e18) a secondary seed would receive against live `totalSupply()`.
    function secondaryGraduationUsd(address baseToken, uint256 seedAmount) public view returns (uint256) {
        return _secondaryGraduationUsd(IERC20(baseToken).totalSupply(), seedAmount);
    }

    /// @notice Quote-asset units of the current secondary activation fee (0 if the USD fee is unset).
    function quoteSecondaryActivationFee(address quoteAsset) public view returns (uint256) {
        uint256 usd = feeManager.secondaryPairActivationFeeUsd();
        if (usd == 0) return 0;
        if (!oracleAdapter.isHealthy(quoteAsset)) revert QuoteOracleUnavailable(quoteAsset);
        return oracleAdapter.quoteAmountForUsd(quoteAsset, usd);
    }

    function _previewCurve(address quoteAsset, uint256 supply, uint256 graduationUsd)
        internal
        view
        returns (uint256 graduationTarget, uint256 virtualQuote0, uint256 virtualToken0, uint256 curveSupply)
    {
        LaunchConfig memory cfg = launchConfig;
        if (supply == 0) revert InvalidConfig();
        if (!oracleAdapter.isHealthy(quoteAsset)) revert QuoteOracleUnavailable(quoteAsset);

        graduationTarget = oracleAdapter.quoteAmountForUsd(quoteAsset, graduationUsd);
        if (graduationTarget == 0) revert QuoteOracleUnavailable(quoteAsset);

        virtualQuote0 = (graduationTarget * cfg.virtualQuoteBps) / 10_000;
        if (virtualQuote0 == 0) virtualQuote0 = 1;

        // S = total * (vQ0 + Q) / (2 vQ0 + Q)
        curveSupply = Math.mulDiv(supply, virtualQuote0 + graduationTarget, 2 * virtualQuote0 + graduationTarget);
        // vT0 = S * (vQ0 + Q) / Q
        virtualToken0 = Math.mulDiv(curveSupply, virtualQuote0 + graduationTarget, graduationTarget);
    }

    function _canLaunchSecondary(address tokenCreator) internal view returns (bool) {
        if (msg.sender == tokenCreator) return true;
        if (accessManager.hasRole(accessManager.ASSET_MANAGER_ROLE(), msg.sender)) return true;
        if (accessManager.hasRole(SUPER_ADMIN_ROLE, msg.sender)) return true;
        return false;
    }

    function _isGraduated(IPairRegistry.Pair memory p) internal pure returns (bool) {
        IPairRegistry.MarketStatus status = p.status;
        if (status == IPairRegistry.MarketStatus.PAUSED || status == IPairRegistry.MarketStatus.DEPRECATED) {
            status = p.statusBeforePause;
        }
        return status == IPairRegistry.MarketStatus.GRADUATED;
    }

    function _setLaunchConfig(LaunchConfig memory config) internal {
        _validateLaunchConfig(config);
        _validateSecondaryMinGraduationUsd(secondaryMinGraduationUsd, config.graduationTargetUsd);
        launchConfig = config;
        emit LaunchConfigUpdated(config);
    }

    function _validateLaunchConfig(LaunchConfig memory config) internal view {
        if (
            config.totalSupply < tokenFactory.MIN_SUPPLY() || config.totalSupply > tokenFactory.MAX_SUPPLY()
                || config.graduationTargetUsd == 0 || config.virtualQuoteBps == 0 || config.virtualQuoteBps > 10_000
        ) revert InvalidConfig();
    }

    function _minSecondarySeedAmount(uint256 supply) internal view returns (uint256) {
        uint256 fromBps = Math.mulDiv(supply, secondaryMinSeedBps, BPS_DENOMINATOR, Math.Rounding.Ceil);
        uint256 fromFloor =
            Math.mulDiv(secondaryMinGraduationUsd, supply, launchConfig.graduationTargetUsd, Math.Rounding.Ceil);
        return fromBps > fromFloor ? fromBps : fromFloor;
    }

    function _secondaryGraduationUsd(uint256 supply, uint256 seedAmount) internal view returns (uint256) {
        if (supply == 0) revert InvalidConfig();
        return Math.mulDiv(launchConfig.graduationTargetUsd, seedAmount, supply);
    }

    function _validateSecondaryMinGraduationUsd(uint256 usd, uint256 primaryGraduationUsd) internal pure {
        if (usd < MIN_SECONDARY_MIN_GRADUATION_USD || usd > MAX_SECONDARY_MIN_GRADUATION_USD) {
            uint256 bound = usd < MIN_SECONDARY_MIN_GRADUATION_USD
                ? MIN_SECONDARY_MIN_GRADUATION_USD
                : MAX_SECONDARY_MIN_GRADUATION_USD;
            revert SecondaryBootstrapInvalid(usd, bound);
        }
        if (usd > primaryGraduationUsd) revert SecondaryBootstrapInvalid(usd, primaryGraduationUsd);
    }
}
