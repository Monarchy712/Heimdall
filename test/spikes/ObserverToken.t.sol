// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ObserverToken} from "../../src/spikes/ObserverToken.sol";
import {IAcl} from "./SumSpike.t.sol";

contract ObserverTokenTest is TestFhevm {
    ObserverToken token;
    IAcl acl;
    address holder = makeAddr("holder");
    address observer = makeAddr("observer");

    function setUp() public override {
        super.setUp();
        token = new ObserverToken();
        acl = IAcl(ZamaConfig.getCoprocessorConfig().ACLAddress);
    }

    function _balance() internal view returns (bytes32) {
        return euint64.unwrap(token.confidentialBalanceOf(holder));
    }

    function test_removedObserverKeepsOldAmountsAndGetsNoNewOnes() public {
        token.mint(holder, 1000);
        bytes32 beforeObserver = _balance();
        vm.prank(holder);
        token.setObserver(holder, observer);
        token.mint(holder, 500);
        bytes32 during = _balance();
        vm.prank(holder);
        token.setObserver(holder, address(0));
        token.mint(holder, 250);
        bytes32 afterRemoval = _balance();

        assertEq(token.observer(holder), address(0));
        // Setting an observer hands over the current balance, removing one takes nothing back.
        assertTrue(acl.persistAllowed(beforeObserver, observer));
        assertTrue(acl.persistAllowed(during, observer));
        assertFalse(acl.persistAllowed(afterRemoval, observer));
    }

    function test_strangerCannotSetObserver() public {
        vm.prank(observer);
        vm.expectRevert();
        token.setObserver(holder, observer);
    }
}
