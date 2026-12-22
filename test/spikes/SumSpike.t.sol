// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig, ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {SumSpike} from "../../src/spikes/SumSpike.sol";

interface IAcl {
    function allow(bytes32 handle, address account) external;
    function persistAllowed(bytes32 handle, address account) external view returns (bool);
    function multicall(bytes[] calldata data) external returns (bytes[] memory);
}

/// Stands in for a token: creates amounts that the holder and the token can read.
contract Amounts is ZamaMultiChainConfig {
    function put(externalEuint64 e, bytes calldata proof) external returns (euint64 v) {
        v = FHE.fromExternal(e, proof);
        FHE.allowThis(v);
        FHE.allow(v, msg.sender);
    }
}

abstract contract SumSpikeBase is TestFhevm {
    SumSpike spike;
    Amounts token;
    IAcl acl;
    Account holder;
    Account auditor;

    function setUp() public override {
        super.setUp();
        spike = new SumSpike();
        token = new Amounts();
        acl = IAcl(ZamaConfig.getCoprocessorConfig().ACLAddress);
        holder = makeAccount("holder");
        auditor = makeAccount("auditor");
    }

    function _amounts(uint256 n) internal returns (euint64[] memory hs, uint64 clear) {
        hs = new euint64[](n);
        for (uint256 i = 0; i < n; ++i) {
            uint64 x = uint64(1_000_000 + 7 * i);
            clear += x;
            (externalEuint64 e, bytes memory proof) = encryptUint64(x, address(token), holder.addr);
            vm.prank(holder.addr);
            hs[i] = token.put(e, proof);
        }
    }

    /// One wallet transaction: ACL.multicall([allow, allow, ...]).
    function _allowAll(euint64[] memory hs) internal {
        bytes[] memory calls = new bytes[](hs.length);
        for (uint256 i = 0; i < hs.length; ++i) {
            calls[i] = abi.encodeCall(IAcl.allow, (euint64.unwrap(hs[i]), address(spike)));
        }
        vm.prank(holder.addr);
        acl.multicall(calls);
    }
}

contract SumSpikeTest is SumSpikeBase {
    function test_auditorDecryptsTotalInEveryStrategy() public {
        (euint64[] memory hs, uint64 clear) = _amounts(5); // odd, so the tree carries a leftover
        _allowAll(hs);
        for (uint256 s = 0; s < 3; ++s) {
            vm.prank(holder.addr);
            euint64 total = spike.sumFor(hs, auditor.addr, SumSpike.Strategy(s));
            assertEq(decrypt(total, address(spike), auditor.key), clear);
        }
    }

    function test_auditorIsNotAllowedOnAnySingleAmount() public {
        (euint64[] memory hs,) = _amounts(3);
        _allowAll(hs);
        vm.prank(holder.addr);
        spike.sumFor(hs, auditor.addr, SumSpike.Strategy.Tree);
        for (uint256 i = 0; i < hs.length; ++i) {
            assertFalse(acl.persistAllowed(euint64.unwrap(hs[i]), auditor.addr));
        }
    }

    function test_strangerCannotSumTheHoldersAmounts() public {
        (euint64[] memory hs,) = _amounts(2);
        _allowAll(hs);
        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(SumSpike.CallerCannotRead.selector, hs[0]));
        spike.sumFor(hs, stranger, SumSpike.Strategy.Tree);
    }

    function test_failsIfTheHolderDidNotAllowTheContract() public {
        (euint64[] memory hs,) = _amounts(2);
        vm.prank(holder.addr);
        vm.expectRevert();
        spike.sumFor(hs, auditor.addr, SumSpike.Strategy.Tree);
    }
}

/// Largest number of amounts one transaction can sum, under the local copy of the deployed limits.
contract SumSpikeLimits is SumSpikeBase {
    uint256 constant CAP = 260;

    function _works(euint64[] memory all, uint256 n, SumSpike.Strategy s) internal returns (bool ok) {
        euint64[] memory hs = new euint64[](n);
        for (uint256 i = 0; i < n; ++i) {
            hs[i] = all[i];
        }
        uint256 snap = vm.snapshotState();
        resetHCU();
        vm.prank(holder.addr);
        try spike.sumFor(hs, auditor.addr, s) {
            ok = true;
        } catch {}
        vm.revertToState(snap);
    }

    function _max(SumSpike.Strategy s) internal returns (uint256 lo) {
        (euint64[] memory all,) = _amounts(CAP);
        _allowAll(all);
        lo = 1;
        uint256 hi = CAP + 1;
        while (hi - lo > 1) {
            uint256 mid = (lo + hi) / 2;
            if (_works(all, mid, s)) lo = mid;
            else hi = mid;
        }
    }

    function test_limit_sequential() public {
        emit log_named_uint("max handles, sequential", _max(SumSpike.Strategy.Sequential));
    }

    function test_limit_tree() public {
        emit log_named_uint("max handles, balanced tree", _max(SumSpike.Strategy.Tree));
    }

    function test_limit_native() public {
        emit log_named_uint("max handles, native FHE.sum", _max(SumSpike.Strategy.Native));
    }
}
