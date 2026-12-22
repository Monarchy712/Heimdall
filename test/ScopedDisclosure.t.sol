// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Vm} from "forge-std/Vm.sol";
import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig, ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ScopedDisclosure} from "../src/ScopedDisclosure.sol";
import {ObserverToken} from "../src/spikes/ObserverToken.sol";

interface IAcl {
    event Allowed(address indexed caller, address indexed account, bytes32 handle);

    function allow(bytes32 handle, address account) external;
    function allowForDecryption(bytes32[] calldata handles) external;
    function persistAllowed(bytes32 handle, address account) external view returns (bool);
    function multicall(bytes[] calldata data) external returns (bytes[] memory);
    function delegateForUserDecryption(address delegate, address contractAddress, uint64 expirationDate) external;
    function revokeDelegationForUserDecryption(address delegate, address contractAddress) external;
}

/// Stands in for a token: each payment is an amount that the token and both sides can read.
contract Payments is ZamaMultiChainConfig {
    function pay(address from, address to, externalEuint64 e, bytes calldata proof) external returns (euint64 v) {
        v = FHE.fromExternal(e, proof);
        FHE.allowThis(v);
        FHE.allow(v, from);
        FHE.allow(v, to);
    }
}

/// Tries to turn a total into a new value and use that.
contract Launderer is ZamaMultiChainConfig {
    function copy(euint64 v) external returns (euint64 w) {
        w = FHE.add(v, 0);
        FHE.allow(w, msg.sender);
    }
}

abstract contract DisclosureBase is TestFhevm {
    ScopedDisclosure sd;
    Payments token;
    IAcl acl;
    Account holder;
    Account payer;
    Account auditor;
    Account auditor2;
    address constant ANY = address(type(uint160).max);

    function setUp() public virtual override {
        super.setUp();
        sd = new ScopedDisclosure();
        token = new Payments();
        acl = IAcl(ZamaConfig.getCoprocessorConfig().ACLAddress);
        holder = makeAccount("holder");
        payer = makeAccount("payer");
        auditor = makeAccount("auditor");
        auditor2 = makeAccount("auditor2");
        vm.roll(1_000);
        vm.warp(1_800_000_000);
    }

    function _pay(uint64 x) internal returns (euint64) {
        (externalEuint64 e, bytes memory proof) = encryptUint64(x, address(token), address(this));
        return token.pay(payer.addr, holder.addr, e, proof);
    }

    function _payments(uint256 n) internal returns (euint64[] memory hs, uint64 clear) {
        hs = new euint64[](n);
        for (uint256 i = 0; i < n; ++i) {
            uint64 x = uint64(1_000_000 + 7 * i);
            clear += x;
            hs[i] = _pay(x);
        }
    }

    /// One wallet transaction: ACL.multicall([allow, allow, ...]).
    function _allowAll(address who, euint64[] memory hs) internal {
        bytes[] memory calls = new bytes[](hs.length);
        for (uint256 i = 0; i < hs.length; ++i) {
            calls[i] = abi.encodeCall(IAcl.allow, (euint64.unwrap(hs[i]), address(sd)));
        }
        vm.prank(who);
        acl.multicall(calls);
    }

    function _open(address who, address to) internal returns (uint256 id) {
        vm.prank(who);
        id = sd.open(to, address(token), ScopedDisclosure.Direction.In, 1, 999, "Q4");
    }

    function _add(address who, uint256 id, euint64[] memory hs) internal {
        vm.prank(who);
        sd.add(id, hs);
    }

    /// Adding `hs` as `who` must fail with exactly this error.
    function _refuses(address who, uint256 id, euint64[] memory hs, bytes memory err) internal {
        vm.prank(who);
        vm.expectRevert(err);
        sd.add(id, hs);
    }

    function _close(address who, uint256 id) internal returns (euint64 total) {
        vm.prank(who);
        sd.close(id);
        total = _total(id);
    }

    function _total(uint256 id) internal view returns (euint64 total) {
        (,,,,, total) = sd.disclosures(id);
    }

    function _list(euint64 a) internal pure returns (euint64[] memory l) {
        l = new euint64[](1);
        l[0] = a;
    }

    function _list(euint64 a, euint64 b) internal pure returns (euint64[] memory l) {
        l = new euint64[](2);
        (l[0], l[1]) = (a, b);
    }

    function _err(bytes4 e, euint64 a) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(e, a);
    }

    function readAs(euint64 h, address contractAddress, uint256 key) external returns (uint64) {
        return decrypt(h, contractAddress, key);
    }

    function _cannotRead(euint64 h, address contractAddress, Account memory who) internal {
        assertFalse(acl.persistAllowed(euint64.unwrap(h), who.addr));
        vm.expectRevert();
        this.readAs(h, contractAddress, who.key);
    }
}

contract ScopedDisclosureTest is DisclosureBase {
    // ---------------------------------------------------------------- what it is for

    function test_auditorReadsTheTotalAndNothingElse() public {
        (euint64[] memory hs, uint64 clear) = _payments(5);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        euint64 running1 = _total(id);
        _add(holder.addr, id, _list(hs[2], hs[3]));
        euint64 running2 = _total(id);
        _add(holder.addr, id, _list(hs[4]));
        _cannotRead(_total(id), address(sd), auditor); // not before closing
        euint64 total = _close(holder.addr, id);

        assertEq(decrypt(total, address(sd), auditor.key), clear);
        assertEq(decrypt(total, address(sd), holder.key), clear);
        _cannotRead(running1, address(sd), auditor);
        _cannotRead(running2, address(sd), auditor);
        _cannotRead(running1, address(sd), holder);
        for (uint256 i = 0; i < 5; ++i) {
            _cannotRead(hs[i], address(token), auditor);
            _cannotRead(hs[i], address(sd), auditor);
        }
    }

    /// With a real OpenZeppelin token: the amounts are the ones in its ConfidentialTransfer events.
    function test_worksWithARealToken() public {
        ObserverToken real = new ObserverToken();
        real.mint(payer.addr, 1_000);
        euint64[] memory hs = new euint64[](3);
        uint64[3] memory x = [uint64(100), 250, 9];
        for (uint256 i = 0; i < 3; ++i) {
            (externalEuint64 e, bytes memory proof) = encryptUint64(x[i], address(real), payer.addr);
            vm.prank(payer.addr);
            hs[i] = real.confidentialTransfer(holder.addr, e, proof);
        }
        _allowAll(holder.addr, hs);
        vm.startPrank(holder.addr);
        uint256 id = sd.open(auditor.addr, address(real), ScopedDisclosure.Direction.In, 1, 999, "");
        sd.add(id, hs);
        sd.close(id);
        vm.stopPrank();
        assertEq(decrypt(_total(id), address(sd), auditor.key), 359);
        for (uint256 i = 0; i < 3; ++i) {
            _cannotRead(hs[i], address(real), auditor);
        }
    }

    function test_openStoresAndPublishesTheScope() public {
        vm.expectEmit();
        emit ScopedDisclosure.Opened(
            1, holder.addr, auditor.addr, address(token), ScopedDisclosure.Direction.Out, 10, 20, "2026"
        );
        vm.prank(holder.addr);
        uint256 id = sd.open(auditor.addr, address(token), ScopedDisclosure.Direction.Out, 10, 20, "2026");
        (address h, uint64 n, bool closed, address a, address t,) = sd.disclosures(id);
        assertEq(abi.encode(h, n, closed, a, t), abi.encode(holder.addr, 0, false, auditor.addr, address(token)));
        assertEq(sd.count(), 1);
    }

    // ---------------------------------------------------------------- nothing changes after closing

    function test_nothingChangesAfterClosing() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        euint64 total = _close(holder.addr, id);
        bytes memory closed = abi.encodeWithSelector(ScopedDisclosure.AlreadyClosed.selector, id);
        _refuses(holder.addr, id, _list(hs[2]), closed);
        vm.prank(holder.addr);
        vm.expectRevert(closed);
        sd.close(id);
        assertEq(euint64.unwrap(_total(id)), euint64.unwrap(total));
    }

    // ---------------------------------------------------------------- who

    function test_onlyTheHolderCanAddOrClose() public {
        (euint64[] memory hs,) = _payments(2);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.NotYourDisclosure.selector, id);
        // the payer can read the same amounts, and still may not touch the holder's disclosure
        _refuses(payer.addr, id, hs, err);
        _add(holder.addr, id, hs);
        vm.prank(auditor.addr);
        vm.expectRevert(err);
        sd.close(id);
        vm.prank(holder.addr);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.NotYourDisclosure.selector, 99));
        sd.close(99);
    }

    function test_refusesAnAmountTheCallerCannotRead() public {
        (euint64[] memory hs,) = _payments(2);
        _allowAll(holder.addr, hs); // the contract itself has access, the stranger has not
        address stranger = makeAddr("stranger");
        uint256 id = _open(stranger, auditor.addr);
        _refuses(stranger, id, hs, _err(ScopedDisclosure.HolderCannotRead.selector, hs[0]));
    }

    function test_refusesABadAuditor() public {
        vm.startPrank(holder.addr);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.BadAuditor.selector, address(0)));
        sd.open(address(0), address(token), ScopedDisclosure.Direction.In, 1, 2, "");
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.BadAuditor.selector, holder.addr));
        sd.open(holder.addr, address(token), ScopedDisclosure.Direction.In, 1, 2, "");
        vm.stopPrank();
    }

    function test_refusesAPeriodThatIsNotOverOrIsBackwards() public {
        vm.startPrank(holder.addr);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.BadPeriod.selector, 1, 1_000));
        sd.open(auditor.addr, address(token), ScopedDisclosure.Direction.In, 1, 1_000, "");
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.BadPeriod.selector, 5, 4));
        sd.open(auditor.addr, address(token), ScopedDisclosure.Direction.In, 5, 4, "");
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- which amounts

    function test_refusesFewerThanTwoAmounts() public {
        (euint64[] memory hs,) = _payments(1);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _refuses(holder.addr, id, new euint64[](0), abi.encodeWithSelector(ScopedDisclosure.NoAmounts.selector));
        vm.startPrank(holder.addr);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.TooFewAmounts.selector, 0));
        sd.close(id);
        sd.add(id, hs);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.TooFewAmounts.selector, 1));
        sd.close(id);
        vm.stopPrank();
    }

    function test_refusesARepeatedAmountInOneBatchAndAcrossBatches() public {
        (euint64[] memory hs,) = _payments(2);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        bytes memory err = _err(ScopedDisclosure.AmountRepeated.selector, hs[0]);
        _refuses(holder.addr, id, _list(hs[0], hs[0]), err);
        _add(holder.addr, id, _list(hs[0]));
        _refuses(holder.addr, id, _list(hs[1], hs[0]), err);
    }

    function test_refusesAnEmptyAmount() public {
        uint256 id = _open(holder.addr, auditor.addr);
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.EmptyAmount.selector);
        _refuses(holder.addr, id, _list(euint64.wrap(0)), err);
    }

    /// {a, b} and {a, b, c} for one auditor would give c away.
    function test_refusesAnAmountUsedBeforeForTheSameAuditor() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 first = _open(holder.addr, auditor.addr);
        _add(holder.addr, first, _list(hs[0], hs[1]));
        // refused whether the first disclosure is still open or already closed
        uint256 second = _open(holder.addr, auditor.addr);
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[1], first);
        _refuses(holder.addr, second, _list(hs[2], hs[1]), err);
        _close(holder.addr, first);
        _refuses(holder.addr, second, _list(hs[2], hs[1]), err);
        // another auditor may get the same amounts
        uint256 other = _open(holder.addr, auditor2.addr);
        _add(holder.addr, other, hs);
        _close(holder.addr, other);
    }

    function test_theOtherSideOfAPaymentCannotBlockTheHolder() public {
        (euint64[] memory hs, uint64 clear) = _payments(2);
        _allowAll(payer.addr, hs);
        uint256 id = _open(payer.addr, auditor.addr);
        _add(payer.addr, id, hs);
        _close(payer.addr, id);
        uint256 mine = _open(holder.addr, auditor.addr);
        _add(holder.addr, mine, hs);
        assertEq(decrypt(_close(holder.addr, mine), address(sd), auditor.key), clear);
    }

    function test_refusesAPublicAmount() public {
        (euint64[] memory hs,) = _payments(2);
        _allowAll(holder.addr, hs);
        bytes32[] memory open = new bytes32[](1);
        open[0] = euint64.unwrap(hs[1]);
        vm.prank(holder.addr);
        acl.allowForDecryption(open);
        uint256 id = _open(holder.addr, auditor.addr);
        _refuses(holder.addr, id, hs, _err(ScopedDisclosure.AmountIsPublic.selector, hs[1]));
    }

    function test_refusesAnAmountTheAuditorCanAlreadyRead() public {
        (euint64[] memory hs,) = _payments(2);
        _allowAll(holder.addr, hs);
        vm.prank(holder.addr);
        acl.allow(euint64.unwrap(hs[1]), auditor.addr);
        uint256 id = _open(holder.addr, auditor.addr);
        _refuses(holder.addr, id, hs, _err(ScopedDisclosure.AuditorCanRead.selector, hs[1]));
        // the other side of the payments can read them too, so it cannot be the auditor
        uint256 toPayer = _open(holder.addr, payer.addr);
        _refuses(holder.addr, toPayer, hs, _err(ScopedDisclosure.AuditorCanRead.selector, hs[0]));
    }

    function _delegate(address from, address contractAddress, uint64 expiry) internal {
        vm.prank(from);
        acl.delegateForUserDecryption(auditor.addr, contractAddress, expiry);
    }

    function test_refusesAnAuditorWhoIsADelegate() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        address[2][5] memory cases = [
            [holder.addr, address(token)],
            [holder.addr, address(sd)],
            [holder.addr, ANY],
            [address(token), address(sd)],
            [address(token), ANY]
        ];
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        for (uint256 i = 0; i < cases.length; ++i) {
            uint256 snap = vm.snapshotState();
            _delegate(cases[i][0], cases[i][1], uint64(block.timestamp + 1 days));
            bytes memory err =
                abi.encodeWithSelector(ScopedDisclosure.AuditorIsDelegate.selector, cases[i][0], cases[i][1]);
            _refuses(holder.addr, id, _list(hs[2]), err);
            vm.prank(holder.addr);
            vm.expectRevert(err);
            sd.close(id);
            // over in the second it expires
            vm.warp(block.timestamp + 1 days);
            _add(holder.addr, id, _list(hs[2]));
            _close(holder.addr, id);
            vm.revertToState(snap);
        }
    }

    function test_acceptsAnAuditorWhoseDelegationWasRevoked() public {
        (euint64[] memory hs,) = _payments(2);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _delegate(holder.addr, ANY, type(uint64).max);
        vm.roll(block.number + 1);
        vm.prank(holder.addr);
        acl.revokeDelegationForUserDecryption(auditor.addr, ANY);
        _add(holder.addr, id, hs);
        _close(holder.addr, id);
    }

    // ---------------------------------------------------------------- the attack: an old total plus one new payment

    function _closedTotal() internal returns (euint64 total, euint64 fresh) {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        total = _close(holder.addr, id);
        fresh = hs[2];
        _allowAll(holder.addr, _list(total));
    }

    function test_attack_oldTotalPlusOnePaymentForTheSameAuditor() public {
        (euint64 total, euint64 fresh) = _closedTotal();
        uint256 id = _open(holder.addr, auditor.addr);
        // The auditor can read the old total, so two rules refuse it. The clearer one answers first.
        _refuses(holder.addr, id, _list(total, fresh), _err(ScopedDisclosure.AmountIsATotal.selector, total));
    }

    /// Here only the rule about old totals helps: this auditor cannot read the old total, the first auditor can.
    function test_attack_oldTotalPlusOnePaymentForAnotherAuditor() public {
        (euint64 total, euint64 fresh) = _closedTotal();
        assertFalse(acl.persistAllowed(euint64.unwrap(total), auditor2.addr));
        uint256 id = _open(holder.addr, auditor2.addr);
        _refuses(holder.addr, id, _list(fresh, total), _err(ScopedDisclosure.AmountIsATotal.selector, total));
    }

    function test_attack_runningTotalCannotBeAdded() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        euint64 running = _total(id);
        uint256 id2 = _open(holder.addr, auditor2.addr);
        _refuses(holder.addr, id2, _list(running, hs[2]), _err(ScopedDisclosure.HolderCannotRead.selector, running));
    }

    /// Known limit, written down in docs/SPEC.md: a holder who copies the total through another contract gets a new
    /// value that this contract cannot recognise. `heimdall disclosure check` reports it as "extra".
    function test_limit_aCopiedTotalIsNotRecognised() public {
        (euint64 total, euint64 fresh) = _closedTotal();
        Launderer l = new Launderer();
        vm.startPrank(holder.addr);
        acl.allow(euint64.unwrap(total), address(l));
        euint64 copy = l.copy(total);
        vm.stopPrank();
        _allowAll(holder.addr, _list(copy));
        uint256 id = _open(holder.addr, auditor2.addr);
        _add(holder.addr, id, _list(copy, fresh));
        _close(holder.addr, id);
    }

    // ---------------------------------------------------------------- overflow

    /// Known limit: like every encrypted 64-bit addition, the total wraps around at 2^64, and nobody is told.
    function test_limit_totalWrapsAroundAt64Bits() public {
        euint64[] memory hs = new euint64[](3);
        hs[0] = _pay(type(uint64).max);
        hs[1] = _pay(1);
        hs[2] = _pay(41);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, hs);
        assertEq(decrypt(_close(holder.addr, id), address(sd), auditor.key), 41);
    }

    // ---------------------------------------------------------------- no way to pass on access

    /// Every permanent grant the contract makes in a whole life cycle: its own running totals, then the final total to
    /// the auditor and the holder. Nothing else, and never on a payment.
    function test_everyAllowedEventTheContractCauses() public {
        (euint64[] memory hs,) = _payments(5);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        euint64[] memory b2 = new euint64[](3);
        (b2[0], b2[1], b2[2]) = (hs[2], hs[3], hs[4]);
        vm.recordLogs();
        _add(holder.addr, id, _list(hs[0], hs[1]));
        bytes32 running = euint64.unwrap(_total(id));
        _add(holder.addr, id, b2);
        bytes32 total = euint64.unwrap(_close(holder.addr, id));

        Vm.Log[] memory logs = vm.getRecordedLogs();
        address[4] memory account = [address(sd), address(sd), holder.addr, auditor.addr];
        bytes32[4] memory handle = [running, total, total, total];
        uint256 n;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter != address(acl) || logs[i].topics[0] != IAcl.Allowed.selector) continue;
            assertLt(n, 4, "one grant too many");
            assertEq(address(uint160(uint256(logs[i].topics[1]))), address(sd), "caller");
            assertEq(address(uint160(uint256(logs[i].topics[2]))), account[n], "account");
            assertEq(abi.decode(logs[i].data, (bytes32)), handle[n], "handle");
            ++n;
        }
        assertEq(n, 4);
    }

    /// No code path can run foreign code in this contract's name, or destroy it.
    function test_noDelegatecallInTheBytecode() public view {
        bytes memory code = address(sd).code;
        for (uint256 i = 0; i < code.length; ++i) {
            uint8 op = uint8(code[i]);
            assertTrue(op != 0xf4 && op != 0xf2 && op != 0xff, "DELEGATECALL, CALLCODE or SELFDESTRUCT");
            if (op >= 0x60 && op <= 0x7f) i += op - 0x5f; // skip the data of PUSH1 to PUSH32
        }
    }

    // ---------------------------------------------------------------- fuzz

    /// Any payments, split into batches in any way: the total is the sum, and the auditor gets nothing else.
    /// forge-config: default.fuzz.runs = 64
    function testFuzz_anySplitGivesTheSum(uint64[] calldata xs, uint256 seed) public {
        uint256 n = bound(xs.length, 2, 12);
        euint64[] memory hs = new euint64[](n);
        uint64 clear;
        for (uint256 i = 0; i < n; ++i) {
            uint64 x = i < xs.length ? xs[i] : uint64(uint256(keccak256(abi.encode(seed, i))));
            unchecked {
                clear += x; // wraps around exactly like the encrypted sum
            }
            hs[i] = _pay(x);
        }
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        euint64[] memory running = new euint64[](n);
        uint256 batches;
        for (uint256 from = 0; from < n;) {
            uint256 size = bound(uint256(keccak256(abi.encode(seed, "size", from))), 1, n - from);
            euint64[] memory batch = new euint64[](size);
            for (uint256 k = 0; k < size; ++k) {
                batch[k] = hs[from + k];
            }
            _add(holder.addr, id, batch);
            running[batches++] = _total(id);
            from += size;
        }
        euint64 total = _close(holder.addr, id);
        assertEq(decrypt(total, address(sd), auditor.key), clear);
        for (uint256 i = 0; i < n; ++i) {
            assertFalse(acl.persistAllowed(euint64.unwrap(hs[i]), auditor.addr));
        }
        for (uint256 i = 0; i + 1 < batches; ++i) {
            assertFalse(acl.persistAllowed(euint64.unwrap(running[i]), auditor.addr));
            assertFalse(acl.persistAllowed(euint64.unwrap(running[i]), holder.addr));
        }
    }

    /// Two disclosures of the same holder for the same auditor never share an amount, whatever the overlap tried.
    /// forge-config: default.fuzz.runs = 64
    function testFuzz_twoTotalsNeverOverlap(uint8 maskA, uint8 maskB) public {
        (euint64[] memory hs,) = _payments(6);
        _allowAll(holder.addr, hs);
        uint256 a = _open(holder.addr, auditor.addr);
        uint256 b = _open(holder.addr, auditor.addr);
        for (uint256 i = 0; i < 6; ++i) {
            bool inA = maskA & (1 << i) != 0;
            if (inA) _add(holder.addr, a, _list(hs[i]));
            if (maskB & (1 << i) == 0) continue;
            if (inA) {
                bytes memory err = abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[i], a);
                _refuses(holder.addr, b, _list(hs[i]), err);
            } else {
                _add(holder.addr, b, _list(hs[i]));
            }
        }
    }
}
