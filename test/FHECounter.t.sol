// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {FHECounter} from "../src/FHECounter.sol";
import {euint32, externalEuint32} from "encrypted-types/EncryptedTypes.sol";

contract FHECounterTest is TestFhevm {
    FHECounter counter;
    address counterAddress;
    Account alice;

    function setUp() public override {
        super.setUp();
        counter = new FHECounter();
        counterAddress = address(counter);
        alice = makeAccount("alice");
    }

    function test_encryptedCountShouldBeUninitializedAfterDeployment() public view {
        // Expect initial count to be bytes32(0) after deployment,
        // (meaning the encrypted count value is uninitialized)
        assertEq(euint32.unwrap(counter.getCount()), bytes32(0));
    }

    function test_incrementTheCounterByOne() public {
        euint32 encryptedCountBeforeInc = counter.getCount();
        assertEq(euint32.unwrap(encryptedCountBeforeInc), bytes32(0));
        uint32 clearCountBeforeInc = 0;

        // Encrypt constant 1 as a euint32, for `counter`, as Alice
        uint32 clearOne = 1;
        (externalEuint32 encryptedOne, bytes memory inputProof) = encryptUint32(clearOne, counterAddress, alice.addr);

        vm.prank(alice.addr);
        counter.increment(encryptedOne, inputProof);

        // Decrypt the new count as Alice: the contract called FHE.allow(_count, msg.sender)
        uint32 clearCountAfterInc = decrypt(counter.getCount(), counterAddress, alice.key);

        assertEq(clearCountAfterInc, clearCountBeforeInc + clearOne);
    }

    function test_decrementTheCounterByOne() public {
        // Encrypt constant 1 as a euint32, for `counter`, as Alice
        uint32 clearOne = 1;
        (externalEuint32 encryptedOne, bytes memory inputProof) = encryptUint32(clearOne, counterAddress, alice.addr);

        // First increment by 1, count becomes 1
        vm.prank(alice.addr);
        counter.increment(encryptedOne, inputProof);

        // Then decrement by 1, count goes back to 0
        (externalEuint32 encryptedOneDec, bytes memory inputProofDec) =
            encryptUint32(clearOne, counterAddress, alice.addr);
        vm.prank(alice.addr);
        counter.decrement(encryptedOneDec, inputProofDec);

        uint32 clearCountAfterDec = decrypt(counter.getCount(), counterAddress, alice.key);

        assertEq(clearCountAfterDec, 0);
    }
}
