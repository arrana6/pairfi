// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ProtocolControlled} from "../security/ProtocolControlled.sol";
import {PairFiToken} from "./PairFiToken.sol";

/// @title TokenFactory
/// @notice Deploys PairFiToken instances. Only the PairFiFactory may call it so every token that claims to be a
///         PairFi token can be verified via `isPairFiToken`.
contract TokenFactory is ProtocolControlled {
    address public launchFactory;

    mapping(address => bool) public isPairFiToken;
    mapping(address => address) public creatorOf;
    address[] private _tokens;

    event TokenCreated(address indexed token, address indexed creator, string name, string symbol, uint256 totalSupply);
    event LaunchFactorySet(address indexed previous, address indexed current);

    error OnlyLaunchFactory();
    error InvalidSymbol();
    error InvalidName();
    error InvalidSupply();

    uint256 public constant MIN_SUPPLY = 1_000 ether;
    uint256 public constant MAX_SUPPLY = 1_000_000_000_000 ether;

    constructor(address accessManager_) ProtocolControlled(accessManager_) {}

    function setLaunchFactory(address factory_) external onlyRole(SUPER_ADMIN_ROLE) {
        if (factory_ == address(0)) revert ZeroAddress();
        emit LaunchFactorySet(launchFactory, factory_);
        launchFactory = factory_;
    }

    function createToken(
        string calldata name,
        string calldata symbol,
        uint256 totalSupply,
        address creator,
        address recipient
    ) external returns (address token) {
        if (msg.sender != launchFactory) revert OnlyLaunchFactory();
        if (creator == address(0) || recipient == address(0)) revert ZeroAddress();
        _validateSymbol(symbol);
        if (bytes(name).length == 0 || bytes(name).length > 48) revert InvalidName();
        if (totalSupply < MIN_SUPPLY || totalSupply > MAX_SUPPLY) revert InvalidSupply();

        token = address(new PairFiToken(name, symbol, totalSupply, creator, recipient));
        isPairFiToken[token] = true;
        creatorOf[token] = creator;
        _tokens.push(token);

        emit TokenCreated(token, creator, name, symbol, totalSupply);
    }

    function tokenCount() external view returns (uint256) {
        return _tokens.length;
    }

    function tokenAt(uint256 index) external view returns (address) {
        return _tokens[index];
    }

    /// @dev Symbols are 2-12 characters, uppercase A-Z or digits. Uniqueness is intentionally NOT enforced —
    ///      users must verify contract addresses, and the frontend warns about look-alike tickers.
    function _validateSymbol(string calldata symbol) internal pure {
        bytes memory b = bytes(symbol);
        if (b.length < 2 || b.length > 12) revert InvalidSymbol();
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 c = b[i];
            bool upper = c >= 0x41 && c <= 0x5A;
            bool digit = c >= 0x30 && c <= 0x39;
            if (!upper && !digit) revert InvalidSymbol();
        }
    }
}
