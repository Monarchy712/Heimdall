// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Vm} from "forge-std/Vm.sol";
import {euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ScopedDisclosure} from "../src/ScopedDisclosure.sol";
import {DisclosureBase, IAcl} from "./ScopedDisclosure.t.sol";

interface IAclMore {
    function isAllowed(bytes32 handle, address account) external view returns (bool);
}

/// A holder that is a contract, so that it can look at temporary access inside its own transaction.
contract ContractHolder {
    function addAndLook(ScopedDisclosure sd, IAcl acl, address auditor, euint64[] calldata hs) external returns (bool) {
        for (uint256 i = 0; i < hs.length; ++i) {
            acl.allow(euint64.unwrap(hs[i]), address(sd));
        }
        uint256 id = sd.open(auditor, address(1), ScopedDisclosure.Direction.In, 1, 999, "");
        sd.add(id, hs);
        (,,,,,, euint64 running) = sd.disclosures(id);
        return IAclMore(address(acl)).isAllowed(euint64.unwrap(running), auditor);
    }
}

/// What `test_everyAllowedEvent*` leave out (P7-F): they skip every ACL event but `Allowed`, and temporary access has no event.
contract ScopedDisclosureAccessTest is DisclosureBase {
    function test_theAclHearsNothingButAllowed() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        vm.recordLogs();
        _add(holder.addr, id, hs);
        _close(holder.addr, id);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter == address(acl)) {
                assertEq(logs[i].topics[0], IAcl.Allowed.selector, "another ACL event");
            }
        }
    }

    function test_noTemporaryAccessToTheRunningTotal() public {
        ContractHolder h = new ContractHolder();
        euint64[] memory hs = new euint64[](2);
        for (uint64 i = 0; i < 2; ++i) {
            (externalEuint64 e, bytes memory proof) = encryptUint64(5 + i, address(token), address(this));
            hs[i] = token.pay(payer.addr, address(h), e, proof);
        }
        assertFalse(h.addAndLook(sd, acl, auditor.addr, hs));
    }
}
