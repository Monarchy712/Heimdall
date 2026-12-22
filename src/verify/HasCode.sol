// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

/// @title Ask in one eth_call which addresses are contracts
/// @notice Never deployed. Heimdall sends this creation code in an eth_call, and the constructor returns the answers
/// instead of contract code. Anybody can write thousands of addresses into an event, and one question for each would
/// stop the hourly data job.
/// @dev Output: 0x01, then one byte per address: 0x01 for a contract, 0x00 for a wallet. Code that starts with 0xEF0100
/// is a wallet that uses the code of a contract (EIP-7702), and it stays a wallet. The leading 0x01 is there because
/// creation code may not return data that starts with 0xEF (EIP-3541).
contract HasCode {
    constructor(address[] memory all) {
        bytes memory out = new bytes(1 + all.length);
        out[0] = 0x01;
        for (uint256 i = 0; i < all.length; ++i) {
            address a = all[i];
            if (a.code.length == 0) continue;
            bytes32 head;
            assembly {
                extcodecopy(a, 0, 0, 3)
                head := and(mload(0), shl(232, 0xffffff))
            }
            if (bytes3(head) != 0xef0100) out[i + 1] = 0x01;
        }
        assembly {
            return(add(out, 32), mload(out))
        }
    }
}
