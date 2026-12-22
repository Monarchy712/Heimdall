// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ScopedDisclosure} from "../src/ScopedDisclosure.sol";
import {DisclosureBase} from "./ScopedDisclosure.t.sol";

/// How many amounts one `add` can take under the local copy of the deployed limits, and what it costs.
contract ScopedDisclosureLimits is DisclosureBase {
    uint256 constant CAP = 140;
    euint64[] all;
    uint256 id;

    function setUp() public override {
        super.setUp();
        (euint64[] memory hs,) = _payments(CAP + 2);
        _allowAll(holder.addr, hs);
        for (uint256 i = 0; i < hs.length; ++i) {
            all.push(hs[i]);
        }
        id = _open(holder.addr, auditor.addr);
    }

    function _slice(uint256 n) internal view returns (euint64[] memory hs) {
        hs = new euint64[](n);
        for (uint256 i = 0; i < n; ++i) {
            hs[i] = all[i];
        }
    }

    function _works(uint256 n) internal returns (bool ok) {
        euint64[] memory hs = _slice(n);
        uint256 snap = vm.snapshotState();
        resetHCU();
        vm.prank(holder.addr);
        try sd.add(id, hs) {
            ok = true;
        } catch {}
        vm.revertToState(snap);
    }

    function _max() internal returns (uint256 lo) {
        lo = 1;
        uint256 hi = CAP + 1;
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            if (_works(mid)) lo = mid;
            else hi = mid;
        }
    }

    function _later() internal {
        euint64[] memory two = _list(all[CAP], all[CAP + 1]);
        _add(holder.addr, id, two);
    }

    function _gas(uint256 n) internal returns (uint256 used) {
        euint64[] memory hs = _slice(n);
        resetHCU();
        vm.startPrank(holder.addr);
        used = gasleft();
        sd.add(id, hs);
        used -= gasleft();
        vm.stopPrank();
    }

    function test_limit_firstBatch() public {
        uint256 most = _max();
        emit log_named_uint("most amounts in the first batch", most);
        assertGe(most, 100);
    }

    function test_limit_laterBatch() public {
        _later();
        uint256 most = _max();
        emit log_named_uint("most amounts in a later batch", most);
        assertGe(most, 100);
    }

    function test_gas_batchOf100() public {
        _later();
        emit log_named_uint("gas for a later batch of 100, without the transaction's own cost", _gas(100));
    }

    // ---------------------------------------------------------------- the same in one transaction

    function _disclose(euint64[] memory hs) internal {
        sd.disclose(auditor2.addr, address(token), ScopedDisclosure.Direction.In, 1, 999, "Q4", hs);
    }

    function _fits(uint256 n) internal returns (bool ok) {
        euint64[] memory hs = _slice(n);
        uint256 snap = vm.snapshotState();
        resetHCU();
        vm.prank(holder.addr);
        try sd.disclose(auditor2.addr, address(token), ScopedDisclosure.Direction.In, 1, 999, "Q4", hs) {
            ok = true;
        } catch {}
        vm.revertToState(snap);
    }

    function test_limit_oneTransaction() public {
        uint256 lo = 2;
        uint256 hi = CAP + 1;
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            if (_fits(mid)) lo = mid;
            else hi = mid;
        }
        emit log_named_uint("most amounts in one transaction", lo);
        assertGe(lo, 100);
    }

    function test_gas_discloseOf100() public {
        euint64[] memory hs = _slice(100);
        resetHCU();
        vm.startPrank(holder.addr);
        uint256 used = gasleft();
        _disclose(hs);
        used -= gasleft();
        vm.stopPrank();
        emit log_named_uint("gas for disclose with 100, without the transaction's own cost", used);
    }
}
