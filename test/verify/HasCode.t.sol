// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {Test} from "forge-std/Test.sol";
import {HasCode} from "../../src/verify/HasCode.sol";

contract HasCodeTest is Test {
    function _ask(address[] memory all) private returns (bytes memory out) {
        bytes memory code = abi.encodePacked(type(HasCode).creationCode, abi.encode(all));
        address at;
        assembly {
            at := create(0, add(code, 32), mload(code))
        }
        out = at.code;
    }

    function test_tellsContractsFromWallets() public {
        address[] memory all = new address[](4);
        all[0] = address(this);
        all[1] = makeAddr("wallet");
        all[2] = makeAddr("wallet with borrowed code");
        all[3] = makeAddr("contract with 23 bytes");
        vm.etch(all[2], abi.encodePacked(hex"ef0100", address(this)));
        vm.etch(all[3], abi.encodePacked(hex"600100", address(this)));
        assertEq(_ask(all), hex"0101000001");
    }

    function test_answersForOneThousandAddresses() public {
        address[] memory all = new address[](1_000);
        for (uint256 i = 0; i < all.length; ++i) {
            all[i] = address(uint160(0xcafe0000 + i));
        }
        all[999] = address(this);
        bytes memory out = _ask(all);
        assertEq(out.length, 1_001);
        assertEq(uint8(out[1_000]), 1);
        assertEq(uint8(out[999]), 0);
    }
}
