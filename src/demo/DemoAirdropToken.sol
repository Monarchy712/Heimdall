// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title Demo of a contract that hides behind an airdrop
/// @notice It offers to make a payment, keeps permanent access to the amount, and then sends the caller a worthless
/// token of its own. A scanner that trusts "contracts of tokens you hold" would call its access normal. Heimdall must
/// not: a token is expected on its own values only.
contract DemoAirdropToken is ZamaMultiChainConfig, ERC7984 {
    constructor() ERC7984("Heimdall Demo Airdrop", "demoDROP", "") {}

    /// @notice Pay `to` from the caller's tokens. `amount` must be encrypted for `token` and this contract.
    function payAndGetAirdrop(IERC7984 token, address to, externalEuint64 amount, bytes calldata proof) external {
        euint64 sent = token.confidentialTransferFrom(msg.sender, to, amount, proof);
        FHE.allowThis(sent);
        _mint(msg.sender, FHE.asEuint64(1_000_000));
    }
}
