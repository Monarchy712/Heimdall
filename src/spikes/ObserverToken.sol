// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {
    ERC7984ObserverAccess
} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ObserverAccess.sol";

/// @title Test token with OpenZeppelin's per-account observers
/// @notice Test values only. Anyone can mint, and mint amounts are public.
contract ObserverToken is ZamaMultiChainConfig, ERC7984ObserverAccess {
    constructor() ERC7984("Heimdall Test Observer Token", "hTEST", "") {}

    /// @notice Mint a public test amount to `to`.
    function mint(address to, uint64 amount) external {
        _mint(to, FHE.asEuint64(amount));
    }
}
