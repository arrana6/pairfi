// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice TESTNET / LOCAL ONLY. A configurable-decimals ERC-20 with an open faucet used to simulate quote assets
///         (TEST-BTC, TEST-NVDA, ...) before production assets are registered. Never deploy to mainnet.
contract MockERC20 is ERC20 {
    uint8 private immutable _decimals;
    uint256 public constant FAUCET_AMOUNT_UNITS = 1_000;

    event Faucet(address indexed to, uint256 amount);

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        _decimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    /// @notice Anyone can claim 1,000 whole units for testing.
    function faucet() external {
        uint256 amount = FAUCET_AMOUNT_UNITS * (10 ** _decimals);
        _mint(msg.sender, amount);
        emit Faucet(msg.sender, amount);
    }
}
