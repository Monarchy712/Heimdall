// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title P1 spike: make many encrypted amounts cheaply, to find how many one transaction can sum
/// @notice Test values only. The inputs are public.
contract HandleMaker is ZamaMultiChainConfig {
    event Made(address indexed owner, euint64[] amounts);

    /// @notice Encrypt each value and allow it to the caller and to `reader`.
    function make(uint64[] calldata values, address reader) external {
        euint64[] memory out = new euint64[](values.length);
        for (uint256 i = 0; i < values.length; ++i) {
            out[i] = FHE.asEuint64(values[i]);
            FHE.allow(out[i], msg.sender);
            FHE.allow(out[i], reader);
        }
        emit Made(msg.sender, out);
    }
}
