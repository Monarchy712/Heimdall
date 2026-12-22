// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {
    ERC7984ObserverAccess
} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ObserverAccess.sol";

/// @title Demo token with two kinds of extra readers
/// @notice Test values only: anyone can mint. A holder can choose an observer (OpenZeppelin's extension). The deployer
/// can also let an account read every holder's amounts, the way Zama's wrapper does it: the token itself delegates,
/// for every contract. Holders did not choose that reader and cannot remove it.
contract DemoToken is ZamaMultiChainConfig, ERC7984ObserverAccess {
    address private constant EVERY_CONTRACT = address(type(uint160).max);
    address public immutable deployer = msg.sender;

    error OnlyDeployer();

    constructor() ERC7984("Heimdall Demo Euro", "demoEUR", "") {}

    /// @notice Mint a test amount to `to`. The amount is public.
    function mint(address to, uint64 amount) external {
        _mint(to, FHE.asEuint64(amount));
    }

    /// @notice Let `reader` read every amount this token can read, without an end date.
    function addReader(address reader) external {
        if (msg.sender != deployer) revert OnlyDeployer();
        FHE.delegateUserDecryptionWithoutExpiration(reader, EVERY_CONTRACT);
    }
}
