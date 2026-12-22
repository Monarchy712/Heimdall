// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test} from "forge-std/Test.sol";
import {AclMatrix, IAclViews} from "../../src/verify/AclMatrix.sol";

contract FakeAcl is IAclViews {
    mapping(bytes32 => mapping(address => bool)) public persistAllowed;
    mapping(bytes32 => bool) public isAllowedForDecryption;

    function set(bytes32 h, address a) external {
        persistAllowed[h][a] = true;
    }

    function open(bytes32 h) external {
        isAllowedForDecryption[h] = true;
    }
}

contract AclMatrixTest is Test {
    FakeAcl acl = new FakeAcl();

    function _run(bytes32[] memory hs, address[] memory as_) internal returns (bytes memory code) {
        bytes memory init = abi.encodePacked(type(AclMatrix).creationCode, abi.encode(acl, hs, as_));
        address made;
        assembly {
            made := create(0, add(init, 32), mload(init))
        }
        assertTrue(made != address(0));
        code = made.code;
    }

    /// Every bit equals the view function's answer, for any mix of grants and sizes.
    function testFuzz_everyBitIsTheViewAnswer(uint256 seed, uint8 nh, uint8 na) public {
        uint256 h = bound(nh, 0, 12);
        uint256 a = bound(na, 0, 40);
        bytes32[] memory hs = new bytes32[](h);
        address[] memory as_ = new address[](a);
        for (uint256 i = 0; i < h; ++i) {
            hs[i] = keccak256(abi.encode(seed, "h", i));
            if (uint256(keccak256(abi.encode(seed, "p", i))) % 3 == 0) acl.open(hs[i]);
        }
        for (uint256 j = 0; j < a; ++j) {
            as_[j] = address(uint160(uint256(keccak256(abi.encode(seed, "a", j)))));
            for (uint256 i = 0; i < h; ++i) {
                if (uint256(keccak256(abi.encode(seed, i, j))) % 4 == 0) acl.set(hs[i], as_[j]);
            }
        }
        bytes memory out = _run(hs, as_);
        assertEq(out.length, 1 + (h * (a + 1) + 7) / 8);
        assertEq(uint8(out[0]), 1);
        uint256 k = 8;
        for (uint256 i = 0; i < h; ++i) {
            assertEq(_bit(out, k++), acl.isAllowedForDecryption(hs[i]));
            for (uint256 j = 0; j < a; ++j) {
                assertEq(_bit(out, k++), acl.persistAllowed(hs[i], as_[j]));
            }
        }
    }

    function _bit(bytes memory out, uint256 k) internal pure returns (bool) {
        return uint8(out[k >> 3]) & (0x80 >> (k & 7)) != 0;
    }
}
