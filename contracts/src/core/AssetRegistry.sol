// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {IAssetRegistry} from "../interfaces/IAssetRegistry.sol";
import {IEmergencyManager} from "../interfaces/IEmergencyManager.sol";

/// @title AssetRegistry
/// @notice Curated registry of assets that may be used as the quote side of a PairFi market.
///         An asset is identified by (chainId, contract address) — never by name, ticker or logo.
/// @dev Lifecycle: addAsset (ASSET_MANAGER) -> PENDING -> approveAsset (RISK_MANAGER) -> ACTIVE.
///      Only ACTIVE assets can be selected when creating a new market.
///      Oracle changes and verification changes are reserved for the super admin (timelocked multisig).
contract AssetRegistry is ProtocolControlled, IAssetRegistry {
    IEmergencyManager public immutable emergencyManager;

    mapping(address => Asset) private _assets;
    address[] private _assetList;

    error AssetAlreadyRegistered(address token);
    error AssetNotRegistered(address token);
    error InvalidStatusTransition(AssetStatus from, AssetStatus to);
    error RegistryPaused();
    error InvalidDecimals();
    error EmptyString();

    constructor(address accessManager_, address emergencyManager_) ProtocolControlled(accessManager_) {
        if (emergencyManager_ == address(0)) revert ZeroAddress();
        emergencyManager = IEmergencyManager(emergencyManager_);
    }

    modifier whenRegistryActive() {
        if (emergencyManager.assetRegistryPaused()) revert RegistryPaused();
        _;
    }

    modifier registered(address token) {
        if (_assets[token].status == AssetStatus.NONE) revert AssetNotRegistered(token);
        _;
    }

    // ---------------------------------------------------------------------
    // Mutations
    // ---------------------------------------------------------------------

    /// @notice Register a new candidate quote asset. The asset starts as PENDING and must be approved.
    /// @dev Decimals are read from the token contract so the registry never trusts a caller-supplied value.
    function addAsset(
        address token,
        AssetType assetType,
        string calldata symbol,
        string calldata name,
        address oracle,
        VerificationLevel verification
    ) external onlyRole(accessManager.ASSET_MANAGER_ROLE()) whenRegistryActive {
        if (token == address(0)) revert ZeroAddress();
        if (_assets[token].status != AssetStatus.NONE) revert AssetAlreadyRegistered(token);
        if (bytes(symbol).length == 0 || bytes(name).length == 0) revert EmptyString();

        uint8 decimals = IERC20Metadata(token).decimals();
        if (decimals > 36) revert InvalidDecimals();

        _assets[token] = Asset({
            token: token,
            chainId: uint64(block.chainid),
            decimals: decimals,
            assetType: assetType,
            status: AssetStatus.PENDING,
            verification: verification,
            oracle: oracle,
            addedAt: uint64(block.timestamp),
            symbol: symbol,
            name: name
        });
        _assetList.push(token);

        emit AssetAdded(token, uint64(block.chainid), assetType, symbol, name, decimals, oracle, verification);
        emit AssetStatusChanged(token, AssetStatus.NONE, AssetStatus.PENDING, "added");
    }

    function updateAsset(address token, string calldata symbol, string calldata name, AssetType assetType)
        external
        onlyRole(accessManager.ASSET_MANAGER_ROLE())
        registered(token)
    {
        if (bytes(symbol).length == 0 || bytes(name).length == 0) revert EmptyString();
        Asset storage a = _assets[token];
        a.symbol = symbol;
        a.name = name;
        a.assetType = assetType;
        emit AssetUpdated(token, symbol, name, assetType);
    }

    /// @notice Move a PENDING asset to ACTIVE. Separated from addAsset so that adding and approving are
    ///         performed by different roles (four-eyes principle).
    function approveAsset(address token)
        external
        onlyAnyRole(accessManager.RISK_MANAGER_ROLE(), SUPER_ADMIN_ROLE)
        whenRegistryActive
        registered(token)
    {
        _transition(token, AssetStatus.PENDING, AssetStatus.ACTIVE, "approved");
    }

    function pauseAsset(address token, string calldata reason)
        external
        onlyAnyRole(accessManager.RISK_MANAGER_ROLE(), accessManager.EMERGENCY_ROLE())
        registered(token)
    {
        _transition(token, AssetStatus.ACTIVE, AssetStatus.PAUSED, reason);
    }

    function unpauseAsset(address token)
        external
        onlyAnyRole(accessManager.RISK_MANAGER_ROLE(), SUPER_ADMIN_ROLE)
        whenRegistryActive
        registered(token)
    {
        _transition(token, AssetStatus.PAUSED, AssetStatus.ACTIVE, "unpaused");
    }

    /// @notice Permanently retire an asset. Existing markets keep trading; no new markets can use it.
    function deprecateAsset(address token, string calldata reason)
        external
        onlyRole(SUPER_ADMIN_ROLE)
        registered(token)
    {
        AssetStatus from = _assets[token].status;
        if (from == AssetStatus.DEPRECATED) revert InvalidStatusTransition(from, AssetStatus.DEPRECATED);
        _assets[token].status = AssetStatus.DEPRECATED;
        emit AssetStatusChanged(token, from, AssetStatus.DEPRECATED, reason);
    }

    function setOracle(address token, address oracle) external onlyRole(SUPER_ADMIN_ROLE) registered(token) {
        address previous = _assets[token].oracle;
        _assets[token].oracle = oracle;
        emit AssetOracleSet(token, previous, oracle);
    }

    function setVerificationLevel(address token, VerificationLevel level)
        external
        onlyRole(SUPER_ADMIN_ROLE)
        registered(token)
    {
        VerificationLevel previous = _assets[token].verification;
        _assets[token].verification = level;
        emit AssetVerificationSet(token, previous, level);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function getAsset(address token) external view returns (Asset memory) {
        return _assets[token];
    }

    function isActiveQuote(address token) external view returns (bool) {
        return _assets[token].status == AssetStatus.ACTIVE;
    }

    function isRegistered(address token) external view returns (bool) {
        return _assets[token].status != AssetStatus.NONE;
    }

    function assetCount() external view returns (uint256) {
        return _assetList.length;
    }

    function assetAt(uint256 index) external view returns (address) {
        return _assetList[index];
    }

    function allAssets() external view returns (Asset[] memory list) {
        list = new Asset[](_assetList.length);
        for (uint256 i = 0; i < _assetList.length; i++) {
            list[i] = _assets[_assetList[i]];
        }
    }

    // ---------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------

    function _transition(address token, AssetStatus expectedFrom, AssetStatus to, string memory reason) internal {
        AssetStatus from = _assets[token].status;
        if (from != expectedFrom) revert InvalidStatusTransition(from, to);
        _assets[token].status = to;
        emit AssetStatusChanged(token, from, to, reason);
    }
}
