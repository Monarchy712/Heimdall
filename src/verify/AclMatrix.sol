// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

interface IAclViews {
    function persistAllowed(bytes32 handle, address account) external view returns (bool);
    function isAllowedForDecryption(bytes32 handle) external view returns (bool);
}

/// @title Ask the ACL about every (handle, account) pair in one eth_call
/// @notice Never deployed. Heimdall sends this creation code in an eth_call, and the constructor returns the answers
/// instead of contract code. Each answer comes from the ACL's own view functions at the block of the call.
/// @dev Output: 0x01, then one bit per answer, most significant bit first. For each handle: one bit for
/// `isAllowedForDecryption`, then one bit per account for `persistAllowed`. The leading 0x01 is there because creation
/// code may not return data that starts with 0xEF (EIP-3541).
contract AclMatrix {
    constructor(IAclViews acl, bytes32[] memory handles, address[] memory accounts) {
        uint256 bits = handles.length * (accounts.length + 1);
        bytes memory out = new bytes(1 + (bits + 7) / 8);
        out[0] = 0x01;
        uint256 k = 8;
        for (uint256 i = 0; i < handles.length; ++i) {
            if (acl.isAllowedForDecryption(handles[i])) _set(out, k);
            ++k;
            for (uint256 j = 0; j < accounts.length; ++j) {
                if (acl.persistAllowed(handles[i], accounts[j])) _set(out, k);
                ++k;
            }
        }
        assembly {
            return(add(out, 32), mload(out))
        }
    }

    function _set(bytes memory out, uint256 k) private pure {
        out[k >> 3] |= bytes1(uint8(0x80 >> (k & 7)));
    }
}
