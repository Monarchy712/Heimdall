// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title P1 spike: sum encrypted amounts and show only the total to an auditor
/// @notice Throwaway test contract for GATE 1. ScopedDisclosure (P3) replaces it.
contract SumSpike is ZamaMultiChainConfig {
    enum Strategy {
        Sequential,
        Tree,
        Native
    }

    event Total(address indexed holder, address indexed auditor, euint64 total, uint256 count, Strategy strategy);

    error CallerCannotRead(euint64 amount);
    error NothingToSum();

    /// @notice Sum `amounts` and allow the total, and nothing else, to `auditor` and the caller.
    /// @dev This contract must already be allowed on every handle: the holder calls ACL.allow(handle, address(this)).
    /// The caller must be allowed too. Otherwise anyone could sum another holder's handles through this contract.
    function sumFor(euint64[] calldata amounts, address auditor, Strategy strategy) external returns (euint64 total) {
        uint256 n = amounts.length;
        if (n == 0) revert NothingToSum();
        euint64[] memory v = new euint64[](n);
        for (uint256 i = 0; i < n; ++i) {
            if (!FHE.isSenderAllowed(amounts[i])) revert CallerCannotRead(amounts[i]);
            v[i] = amounts[i];
        }

        if (strategy == Strategy.Native) {
            total = FHE.sum(v);
        } else if (strategy == Strategy.Sequential) {
            total = v[0];
            for (uint256 i = 1; i < n; ++i) {
                total = FHE.add(total, v[i]);
            }
        } else {
            // Add neighbours until one value is left: the same number of adds, but a chain only log2(n) deep.
            while (n > 1) {
                uint256 half = n / 2;
                for (uint256 i = 0; i < half; ++i) {
                    v[i] = FHE.add(v[2 * i], v[2 * i + 1]);
                }
                if (n % 2 == 1) v[half] = v[n - 1];
                n = half + (n % 2);
            }
            total = v[0];
        }

        FHE.allow(total, auditor);
        FHE.allow(total, msg.sender);
        FHE.allowThis(total); // decryption needs the contract itself to be allowed on the handle
        emit Total(msg.sender, auditor, total, amounts.length, strategy);
    }
}
