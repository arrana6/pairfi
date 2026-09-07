// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title PairFiToken
/// @notice Fixed-supply ERC-20 created for every PairFi launch. The full supply is minted once, at creation,
///         to the launch orchestrator which forwards it to the bonding curve. There is no mint, no owner and
///         no transfer restrictions — the token is a plain ERC-20 after launch.
contract PairFiToken is ERC20 {
    address public immutable creator;
    address public immutable tokenFactory;

    constructor(string memory name_, string memory symbol_, uint256 totalSupply_, address creator_, address recipient)
        ERC20(name_, symbol_)
    {
        creator = creator_;
        tokenFactory = msg.sender;
        _mint(recipient, totalSupply_);
    }
}
