// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AggregatorV3Interface} from "../interfaces/IUniswapV2.sol";

/// @notice TESTNET / LOCAL ONLY. Chainlink-compatible price feed with a settable answer and timestamp.
///         Not a production oracle. Price updates are owner-gated so a public testnet cannot be
///         griefed by arbitrary `setAnswer` calls (activation fees / graduation USD conversion).
contract MockAggregatorV3 is AggregatorV3Interface, Ownable {
    uint8 public immutable override decimals;
    string public override description;
    int256 private _answer;
    uint256 private _updatedAt;
    uint80 private _roundId;
    /// @dev When true, `updatedAt` is `block.timestamp` so TEST feeds stay healthy across the 1-day staleness window.
    bool public alwaysFresh;

    constructor(uint8 decimals_, string memory description_, int256 initialAnswer) Ownable(msg.sender) {
        decimals = decimals_;
        description = description_;
        _answer = initialAnswer;
        _updatedAt = block.timestamp;
        _roundId = 1;
    }

    function setAlwaysFresh(bool enabled) external onlyOwner {
        alwaysFresh = enabled;
    }

    function setAnswer(int256 answer) external onlyOwner {
        _answer = answer;
        _updatedAt = block.timestamp;
        _roundId++;
    }

    function setUpdatedAt(uint256 ts) external onlyOwner {
        _updatedAt = ts;
    }

    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)
    {
        uint256 ts = alwaysFresh ? block.timestamp : _updatedAt;
        return (_roundId, _answer, ts, ts, _roundId);
    }
}
