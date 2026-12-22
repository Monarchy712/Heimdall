// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/// @title Demo payout app that keeps access to what it pays
/// @notice The caller must first make this contract an operator. During the payment the token gives the operator
/// temporary access to the amount. This app turns that into permanent access, as real apps on the testnet do.
contract DemoPayouts is ZamaMultiChainConfig {
    /// @notice Pay `to` from the caller's tokens. `amount` must be encrypted for `token` and this contract.
    function pay(IERC7984 token, address to, externalEuint64 amount, bytes calldata proof) external {
        euint64 sent = token.confidentialTransferFrom(msg.sender, to, amount, proof);
        FHE.allowThis(sent);
    }
}
