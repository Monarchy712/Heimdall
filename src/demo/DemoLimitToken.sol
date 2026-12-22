// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "../vendor/openzeppelin-bc5919b/token/ERC7984/ERC7984.sol";

/// @title Demo token whose operators can have an encrypted limit
/// @notice Test values only: anyone can mint. Operator limits are not in an OpenZeppelin release yet, so this uses an
/// unchanged copy of their master branch (see src/vendor/openzeppelin-bc5919b/README.md).
contract DemoLimitToken is ZamaMultiChainConfig, ERC7984 {
    constructor() ERC7984("Heimdall Demo Pound", "demoGBP") {}

    /// @notice Mint a test amount to `to`. The amount is public.
    function mint(address to, uint64 amount) external {
        _mint(msg.sender, to, FHE.asEuint64(amount), bytes32(0));
    }
}
