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

interface IAclDelegations {
    function isHandleDelegatedForUserDecryption(address delegator, address delegate, address contractAddress, bytes32 h)
        external
        view
        returns (bool);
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
        (,,,,,, total) = sd.disclosures(id);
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

    function _pick(euint64[] memory hs, uint256 mask) internal pure returns (euint64[] memory l) {
        l = new euint64[](hs.length);
        uint256 n;
        for (uint256 i = 0; i < hs.length; ++i) {
            if (mask & (1 << i) != 0) l[n++] = hs[i];
        }
        assembly {
            mstore(l, n)
        }
    }

    function _delegate(address from, address contractAddress, uint64 expiry) internal {
        vm.prank(from);
        acl.delegateForUserDecryption(auditor.addr, contractAddress, expiry);
    }

    /// Every delegation to the auditor that the contract can name.
    function _delegations() internal view returns (address[2][5] memory) {
        return [
            [holder.addr, address(token)],
            [holder.addr, address(sd)],
            [holder.addr, ANY],
            [address(token), address(sd)],
            [address(token), ANY]
        ];
    }

    /// The permanent grants in the recorded logs. All of them must come from the disclosure contract.
    function _grantsMade() internal returns (address[] memory accounts, bytes32[] memory handles) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        accounts = new address[](logs.length);
        handles = new bytes32[](logs.length);
        uint256 n;
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter != address(acl) || logs[i].topics[0] != IAcl.Allowed.selector) continue;
            assertEq(address(uint160(uint256(logs[i].topics[1]))), address(sd), "caller");
            accounts[n] = address(uint160(uint256(logs[i].topics[2])));
            handles[n++] = abi.decode(logs[i].data, (bytes32));
        }
        assembly {
            mstore(accounts, n)
            mstore(handles, n)
        }
    }
}

/// Every rule, run once through open, add and close, and once through `disclose` in one transaction.
abstract contract DisclosureRules is DisclosureBase {
    /// One whole disclosure. External, so that a refusal at any step takes back all of it.
    function run(address who, address to, uint256 first, uint256 last, euint64[] calldata hs)
        external
        virtual
        returns (uint256 id);

    function _run(address who, address to, euint64[] memory hs) internal returns (uint256 id) {
        return this.run(who, to, 1, 999, hs);
    }

    function _refusesRun(address who, address to, euint64[] memory hs, bytes memory err) internal {
        uint256 before = sd.count();
        vm.expectRevert(err);
        this.run(who, to, 1, 999, hs);
        assertEq(sd.count(), before);
    }

    function _mine(uint256 n) internal returns (euint64[] memory hs, uint64 clear) {
        (hs, clear) = _payments(n);
        _allowAll(holder.addr, hs);
    }

    // ---------------------------------------------------------------- what it is for

    function test_auditorReadsTheTotalAndNothingElse() public {
        (euint64[] memory hs, uint64 clear) = _mine(5);
        euint64 total = _total(_run(holder.addr, auditor.addr, hs));
        assertEq(decrypt(total, address(sd), auditor.key), clear);
        assertEq(decrypt(total, address(sd), holder.key), clear);
        _cannotRead(total, address(sd), auditor2);
        _cannotRead(total, address(sd), payer);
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
        assertEq(decrypt(_total(_run(holder.addr, auditor.addr, hs)), address(sd), auditor.key), 359);
        for (uint256 i = 0; i < 3; ++i) {
            _cannotRead(hs[i], address(real), auditor);
        }
    }

    function test_storesAndPublishesTheScope() public {
        (euint64[] memory hs,) = _mine(2);
        vm.expectEmit(address(sd));
        emit ScopedDisclosure.Opened(
            1, holder.addr, auditor.addr, address(token), ScopedDisclosure.Direction.In, 10, 20, "Q4"
        );
        vm.expectEmit(address(sd));
        emit ScopedDisclosure.Added(1, hs);
        vm.recordLogs();
        uint256 id = this.run(holder.addr, auditor.addr, 10, 20, hs);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        Vm.Log memory last = logs[logs.length - 1];
        assertEq(last.topics[0], ScopedDisclosure.Closed.selector);
        assertEq(last.data, abi.encode(_total(id), 2));
        (address h, uint64 n, bool closed, bool cancelled, address a, address t,) = sd.disclosures(id);
        assertEq(
            abi.encode(h, n, closed, cancelled, a, t),
            abi.encode(holder.addr, 2, true, false, auditor.addr, address(token))
        );
        assertEq(sd.count(), 1);
    }

    function test_nothingChangesAfterClosing() public {
        (euint64[] memory hs,) = _mine(3);
        uint256 id = _run(holder.addr, auditor.addr, _list(hs[0], hs[1]));
        euint64 total = _total(id);
        bytes memory closed = abi.encodeWithSelector(ScopedDisclosure.AlreadyClosed.selector, id);
        _refuses(holder.addr, id, _list(hs[2]), closed);
        vm.startPrank(holder.addr);
        vm.expectRevert(closed);
        sd.close(id);
        vm.expectRevert(closed);
        sd.cancel(id);
        vm.stopPrank();
        assertEq(euint64.unwrap(_total(id)), euint64.unwrap(total));
    }

    // ---------------------------------------------------------------- who

    function test_refusesAnAmountTheCallerCannotRead() public {
        (euint64[] memory hs,) = _mine(2); // the contract itself has access, the stranger has not
        _refusesRun(makeAddr("stranger"), auditor.addr, hs, _err(ScopedDisclosure.HolderCannotRead.selector, hs[0]));
    }

    function test_refusesABadAuditor() public {
        (euint64[] memory hs,) = _mine(2);
        bytes4 e = ScopedDisclosure.BadAuditor.selector;
        _refusesRun(holder.addr, address(0), hs, abi.encodeWithSelector(e, address(0)));
        _refusesRun(holder.addr, holder.addr, hs, abi.encodeWithSelector(e, holder.addr));
    }

    function test_refusesAPeriodThatIsNotOverOrIsBackwards() public {
        (euint64[] memory hs,) = _mine(2);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.BadPeriod.selector, 1, 1_000));
        this.run(holder.addr, auditor.addr, 1, 1_000, hs);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.BadPeriod.selector, 5, 4));
        this.run(holder.addr, auditor.addr, 5, 4, hs);
    }

    // ---------------------------------------------------------------- which amounts

    function test_refusesFewerThanTwoAmounts() public {
        (euint64[] memory hs,) = _mine(1);
        bytes memory none = abi.encodeWithSelector(ScopedDisclosure.NoAmounts.selector);
        _refusesRun(holder.addr, auditor.addr, new euint64[](0), none);
        bytes memory one = abi.encodeWithSelector(ScopedDisclosure.TooFewAmounts.selector, 1);
        _refusesRun(holder.addr, auditor.addr, hs, one);
    }

    function test_refusesARepeatedAmount() public {
        (euint64[] memory hs,) = _mine(1);
        bytes memory err = _err(ScopedDisclosure.AmountRepeated.selector, hs[0]);
        _refusesRun(holder.addr, auditor.addr, _list(hs[0], hs[0]), err);
    }

    function test_refusesAnEmptyAmount() public {
        (euint64[] memory hs,) = _mine(1);
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.EmptyAmount.selector);
        _refusesRun(holder.addr, auditor.addr, _list(hs[0], euint64.wrap(0)), err);
    }

    /// {a, b} and {a, b, c} for one auditor would give c away.
    function test_refusesAnAmountUsedBeforeForTheSameAuditor() public {
        (euint64[] memory hs,) = _mine(3);
        uint256 first = _run(holder.addr, auditor.addr, _list(hs[0], hs[1]));
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[1], first);
        _refusesRun(holder.addr, auditor.addr, _list(hs[2], hs[1]), err);
        // the same in an open disclosure, whichever route closed the first one
        uint256 second = _open(holder.addr, auditor.addr);
        _refuses(holder.addr, second, _list(hs[2], hs[1]), err);
        // another auditor may get the same amounts
        _run(holder.addr, auditor2.addr, hs);
    }

    /// The first disclosure is not closed yet: its amounts are taken all the same.
    function test_refusesAnAmountOfAnOpenDisclosure() public {
        (euint64[] memory hs,) = _mine(3);
        uint256 first = _open(holder.addr, auditor.addr);
        _add(holder.addr, first, _list(hs[0]));
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[0], first);
        _refusesRun(holder.addr, auditor.addr, hs, err);
    }

    function test_theOtherSideOfAPaymentCannotBlockTheHolder() public {
        (euint64[] memory hs, uint64 clear) = _payments(2);
        _allowAll(payer.addr, hs);
        _run(payer.addr, auditor.addr, hs);
        assertEq(decrypt(_total(_run(holder.addr, auditor.addr, hs)), address(sd), auditor.key), clear);
    }

    function test_refusesAPublicAmount() public {
        (euint64[] memory hs,) = _mine(2);
        bytes32[] memory open = new bytes32[](1);
        open[0] = euint64.unwrap(hs[1]);
        vm.prank(holder.addr);
        acl.allowForDecryption(open);
        _refusesRun(holder.addr, auditor.addr, hs, _err(ScopedDisclosure.AmountIsPublic.selector, hs[1]));
    }

    function test_refusesAnAmountTheAuditorCanAlreadyRead() public {
        (euint64[] memory hs,) = _mine(2);
        vm.prank(holder.addr);
        acl.allow(euint64.unwrap(hs[1]), auditor.addr);
        _refusesRun(holder.addr, auditor.addr, hs, _err(ScopedDisclosure.AuditorCanRead.selector, hs[1]));
        // the other side of the payments can read them too, so it cannot be the auditor
        _refusesRun(holder.addr, payer.addr, hs, _err(ScopedDisclosure.AuditorCanRead.selector, hs[0]));
    }

    function test_refusesAnAuditorWhoIsADelegate() public {
        (euint64[] memory hs,) = _mine(2);
        address[2][5] memory cases = _delegations();
        for (uint256 i = 0; i < cases.length; ++i) {
            uint256 snap = vm.snapshotState();
            _delegate(cases[i][0], cases[i][1], uint64(block.timestamp + 1 days));
            bytes4 e = ScopedDisclosure.AuditorIsDelegate.selector;
            _refusesRun(holder.addr, auditor.addr, hs, abi.encodeWithSelector(e, cases[i][0], cases[i][1]));
            vm.warp(block.timestamp + 1 days - 1);
            _refusesRun(holder.addr, auditor.addr, hs, abi.encodeWithSelector(e, cases[i][0], cases[i][1]));
            // over in the second it expires
            vm.warp(block.timestamp + 1);
            _run(holder.addr, auditor.addr, hs);
            vm.revertToState(snap);
        }
    }

    /// The contract cannot see past delegations. `heimdall disclosure create` looks at the history for that.
    function test_limit_acceptsAnAuditorWhoseDelegationWasRevoked() public {
        (euint64[] memory hs,) = _mine(2);
        _delegate(holder.addr, ANY, type(uint64).max);
        vm.roll(block.number + 1);
        vm.prank(holder.addr);
        acl.revokeDelegationForUserDecryption(auditor.addr, ANY);
        _run(holder.addr, auditor.addr, hs);
    }

    // ---------------------------------------------------------------- the attack: an old total plus one new payment

    function _closedTotal() internal returns (euint64 total, euint64 fresh) {
        (euint64[] memory hs,) = _mine(3);
        total = _total(_run(holder.addr, auditor.addr, _list(hs[0], hs[1])));
        fresh = hs[2];
        _allowAll(holder.addr, _list(total));
    }

    /// The auditor can read the old total, so two rules refuse it. The clearer one answers first.
    function test_attack_oldTotalPlusOnePaymentForTheSameAuditor() public {
        (euint64 total, euint64 fresh) = _closedTotal();
        bytes memory err = _err(ScopedDisclosure.AmountIsATotal.selector, total);
        _refusesRun(holder.addr, auditor.addr, _list(total, fresh), err);
    }

    /// Here only the rule about old totals helps: this auditor cannot read the old total, the first auditor can.
    function test_attack_oldTotalPlusOnePaymentForAnotherAuditor() public {
        (euint64 total, euint64 fresh) = _closedTotal();
        assertFalse(acl.persistAllowed(euint64.unwrap(total), auditor2.addr));
        bytes memory err = _err(ScopedDisclosure.AmountIsATotal.selector, total);
        _refusesRun(holder.addr, auditor2.addr, _list(fresh, total), err);
    }

    function test_attack_runningTotalCannotBeAdded() public {
        (euint64[] memory hs,) = _mine(3);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        euint64 running = _total(id);
        bytes memory err = _err(ScopedDisclosure.HolderCannotRead.selector, running);
        _refusesRun(holder.addr, auditor2.addr, _list(running, hs[2]), err);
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
        _run(holder.addr, auditor2.addr, _list(copy, fresh));
    }

    /// Known limit: like every encrypted 64-bit addition, the total wraps around at 2^64, and nobody is told.
    function test_limit_totalWrapsAroundAt64Bits() public {
        euint64[] memory hs = new euint64[](3);
        hs[0] = _pay(type(uint64).max);
        hs[1] = _pay(1);
        hs[2] = _pay(41);
        _allowAll(holder.addr, hs);
        assertEq(decrypt(_total(_run(holder.addr, auditor.addr, hs)), address(sd), auditor.key), 41);
    }

    /// Known limit (P6-C1): anybody can send an empty payment, without owning a token, and the total is then the other
    /// payment. The contract sees two different encrypted amounts. Only the holder can read them first, so Heimdall's
    /// clients do that before they send.
    function test_limit_anEmptyPaymentDoesNotProtectTheOther() public {
        euint64[] memory hs = _list(_pay(1_234_567), _pay(0));
        _allowAll(holder.addr, hs);
        assertEq(decrypt(_total(_run(holder.addr, auditor.addr, hs)), address(sd), auditor.key), 1_234_567);
    }

    /// Why no rule in the contract can end that: with "at least two amounts above 0", one unit from somebody who tells
    /// the auditor does the same.
    function test_limit_neitherDoesAPaymentTheAuditorKnows() public {
        euint64[] memory hs = _list(_pay(1_234_567), _pay(1));
        _allowAll(holder.addr, hs);
        assertEq(decrypt(_total(_run(holder.addr, auditor.addr, hs)), address(sd), auditor.key) - 1, 1_234_567);
    }

    /// Known limit (P6-C1): the contract gives access to nobody, but its own access opens the payments to an account that
    /// is the holder's delegate for this contract. The contract cannot ask the ACL for a list of delegates.
    /// `disclosure create` and the page find them in the history and refuse.
    function test_limit_theHoldersDelegateForThisContractReadsThePayments() public {
        (euint64[] memory hs,) = _payments(2);
        vm.prank(holder.addr);
        acl.delegateForUserDecryption(auditor2.addr, address(sd), type(uint64).max);
        IAclDelegations d = IAclDelegations(address(acl));
        bytes32 h = euint64.unwrap(hs[0]);
        assertFalse(d.isHandleDelegatedForUserDecryption(holder.addr, auditor2.addr, address(sd), h));
        _allowAll(holder.addr, hs);
        assertTrue(d.isHandleDelegatedForUserDecryption(holder.addr, auditor2.addr, address(sd), h));
    }

    // ---------------------------------------------------------------- no way to pass on access

    /// Every permanent grant in one run: the total to the contract itself, the holder and the auditor. Nothing else,
    /// and never on a payment.
    function test_everyAllowedEventOfOneRun() public {
        (euint64[] memory hs,) = _mine(5);
        vm.recordLogs();
        bytes32 total = euint64.unwrap(_total(_run(holder.addr, auditor.addr, hs)));
        (address[] memory accounts, bytes32[] memory handles) = _grantsMade();
        assertEq(accounts.length, 3);
        address[3] memory want = [address(sd), holder.addr, auditor.addr];
        for (uint256 i = 0; i < 3; ++i) {
            assertEq(accounts[i], want[i], "account");
            assertEq(handles[i], total, "handle");
        }
    }

    // ---------------------------------------------------------------- fuzz

    /// forge-config: default.fuzz.runs = 64
    function testFuzz_theTotalIsTheSum(uint64[] calldata xs, uint256 seed) public {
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
        assertEq(decrypt(_total(_run(holder.addr, auditor.addr, hs)), address(sd), auditor.key), clear);
        for (uint256 i = 0; i < n; ++i) {
            assertFalse(acl.persistAllowed(euint64.unwrap(hs[i]), auditor.addr));
        }
    }

    /// Two disclosures of the same holder for the same auditor never share an amount, whatever the overlap tried.
    /// forge-config: default.fuzz.runs = 64
    function testFuzz_twoRunsNeverOverlap(uint8 maskA, uint8 maskB) public {
        (euint64[] memory hs,) = _mine(8);
        maskA |= 3; // at least two amounts
        maskB |= 192;
        uint256 a = _run(holder.addr, auditor.addr, _pick(hs, maskA));
        uint256 common = maskA & maskB;
        if (common == 0) {
            _run(holder.addr, auditor.addr, _pick(hs, maskB));
            return;
        }
        uint256 i;
        while (common & (1 << i) == 0) ++i;
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[i], a);
        _refusesRun(holder.addr, auditor.addr, _pick(hs, maskB), err);
    }
}

contract StepByStepTest is DisclosureRules {
    function run(address who, address to, uint256 first, uint256 last, euint64[] calldata hs)
        external
        override
        returns (uint256 id)
    {
        vm.startPrank(who);
        id = sd.open(to, address(token), ScopedDisclosure.Direction.In, first, last, "Q4");
        sd.add(id, hs);
        sd.close(id);
        vm.stopPrank();
    }
}

contract OneTransactionTest is DisclosureRules {
    function run(address who, address to, uint256 first, uint256 last, euint64[] calldata hs)
        external
        override
        returns (uint256 id)
    {
        vm.prank(who);
        id = sd.disclose(to, address(token), ScopedDisclosure.Direction.In, first, last, "Q4", hs);
    }

    /// A refusal takes back everything: nothing is opened, and no amount counts as used.
    function test_aRefusalLeavesNothingBehind() public {
        (euint64[] memory hs,) = _mine(2);
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.EmptyAmount.selector);
        _refusesRun(holder.addr, auditor.addr, _list(hs[0], euint64.wrap(0)), err);
        assertEq(sd.usedIn(keccak256(abi.encode(holder.addr, auditor.addr, hs[0]))), 0);
        assertEq(_run(holder.addr, auditor.addr, hs), 1);
    }
}

/// What only the longer route can do: several batches, a wait between them, and giving up.
contract ScopedDisclosureTest is DisclosureBase {
    function test_batchesGiveTheTotalAndNoRunningTotal() public {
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

    function test_openStoresAndPublishesTheScope() public {
        vm.expectEmit();
        emit ScopedDisclosure.Opened(
            1, holder.addr, auditor.addr, address(token), ScopedDisclosure.Direction.Out, 10, 20, "2026"
        );
        vm.prank(holder.addr);
        uint256 id = sd.open(auditor.addr, address(token), ScopedDisclosure.Direction.Out, 10, 20, "2026");
        (address h, uint64 n, bool closed,, address a, address t,) = sd.disclosures(id);
        assertEq(abi.encode(h, n, closed, a, t), abi.encode(holder.addr, 0, false, auditor.addr, address(token)));
        assertEq(sd.count(), 1);
    }

    function test_onlyTheHolderCanAddCloseOrCancel() public {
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
        vm.prank(payer.addr);
        vm.expectRevert(err);
        sd.cancel(id);
        vm.prank(holder.addr);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.NotYourDisclosure.selector, 99));
        sd.close(99);
        vm.prank(holder.addr);
        vm.expectRevert(abi.encodeWithSelector(ScopedDisclosure.NotYourDisclosure.selector, 99));
        sd.cancel(99);
    }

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

    function test_refusesAnAuditorWhoBecameADelegateInBetween() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        address[2][5] memory cases = _delegations();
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

    // ---------------------------------------------------------------- cancel

    function _cancel(address who, uint256 id) internal {
        vm.prank(who);
        sd.cancel(id);
    }

    function _oneTx(address to, euint64[] memory hs) internal returns (uint256 id) {
        vm.prank(holder.addr);
        id = sd.disclose(to, address(token), ScopedDisclosure.Direction.In, 1, 999, "Q4", hs);
    }

    function _refusesOneTx(address to, euint64[] memory hs, bytes memory err) internal {
        vm.prank(holder.addr);
        vm.expectRevert(err);
        sd.disclose(to, address(token), ScopedDisclosure.Direction.In, 1, 999, "Q4", hs);
    }

    function test_cancel_isForGood() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        vm.expectEmit(address(sd));
        emit ScopedDisclosure.Cancelled(id);
        _cancel(holder.addr, id);
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.AlreadyCancelled.selector, id);
        _refuses(holder.addr, id, _list(hs[2]), err);
        vm.startPrank(holder.addr);
        vm.expectRevert(err);
        sd.close(id);
        vm.expectRevert(err);
        sd.cancel(id);
        vm.stopPrank();
        (, uint64 n, bool closed, bool cancelled,,,) = sd.disclosures(id);
        assertEq(abi.encode(n, closed, cancelled), abi.encode(2, false, true));
    }

    /// Cancelling makes no grant, and nobody can read the running total before or after it, the holder included.
    function test_cancel_givesNobodyAccess() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        euint64 running = _total(id);
        vm.recordLogs();
        _cancel(holder.addr, id);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        assertEq(logs[0].topics[0], ScopedDisclosure.Cancelled.selector);
        Account[4] memory all = [holder, auditor, auditor2, payer];
        for (uint256 i = 0; i < all.length; ++i) {
            _cannotRead(running, address(sd), all[i]);
        }
        // and it cannot be put into another disclosure either
        bytes memory err = _err(ScopedDisclosure.HolderCannotRead.selector, running);
        _refusesOneTx(auditor2.addr, _list(running, hs[2]), err);
        _refusesOneTx(auditor.addr, _list(running, hs[2]), err);
    }

    function test_cancel_freesTheAmountsForTheSameAuditorOnce() public {
        (euint64[] memory hs, uint64 clear) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[0], hs[1]));
        _refusesOneTx(auditor.addr, hs, abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[0], id));
        _cancel(holder.addr, id);
        uint256 next = _oneTx(auditor.addr, hs);
        assertEq(decrypt(_total(next), address(sd), auditor.key), clear);
        // now they are used again, by the new disclosure
        uint256 third = _open(holder.addr, auditor.addr);
        bytes memory err = abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[0], next);
        _refuses(holder.addr, third, _list(hs[0]), err);
    }

    /// Cancelling one disclosure must not free the amounts of another one.
    function test_cancel_freesNothingOfAnotherDisclosure() public {
        (euint64[] memory hs,) = _payments(4);
        _allowAll(holder.addr, hs);
        uint256 done = _oneTx(auditor.addr, _list(hs[0], hs[1]));
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, _list(hs[2]));
        _cancel(holder.addr, id);
        euint64[] memory l = _list(hs[2], hs[0]);
        _refusesOneTx(auditor.addr, l, abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[0], done));
        // an amount that moved from a cancelled to an open disclosure stays taken, also when the first is long gone
        uint256 open = _open(holder.addr, auditor.addr);
        _add(holder.addr, open, _list(hs[2]));
        l = _list(hs[3], hs[2]);
        _refusesOneTx(auditor.addr, l, abi.encodeWithSelector(ScopedDisclosure.AmountUsedBefore.selector, hs[2], open));
    }

    /// The other rules look at an amount again after a cancel.
    function test_cancel_skipsNoOtherRule() public {
        (euint64[] memory hs,) = _payments(3);
        _allowAll(holder.addr, hs);
        uint256 id = _open(holder.addr, auditor.addr);
        _add(holder.addr, id, hs);
        _cancel(holder.addr, id);
        uint256 snap = vm.snapshotState();
        vm.prank(holder.addr);
        acl.allow(euint64.unwrap(hs[0]), auditor.addr);
        _refusesOneTx(auditor.addr, hs, _err(ScopedDisclosure.AuditorCanRead.selector, hs[0]));
        vm.revertToState(snap);
        _delegate(holder.addr, ANY, type(uint64).max);
        bytes4 e = ScopedDisclosure.AuditorIsDelegate.selector;
        _refusesOneTx(auditor.addr, hs, abi.encodeWithSelector(e, holder.addr, ANY));
        vm.revertToState(snap);
        _refusesOneTx(auditor.addr, _list(hs[0]), abi.encodeWithSelector(ScopedDisclosure.TooFewAmounts.selector, 1));
        _refusesOneTx(auditor.addr, _list(hs[0], hs[0]), _err(ScopedDisclosure.AmountRepeated.selector, hs[0]));
    }

    function test_cancel_costDoesNotDependOnTheAmounts() public {
        (euint64[] memory hs,) = _payments(42);
        _allowAll(holder.addr, hs);
        uint256 small = _open(holder.addr, auditor.addr);
        _add(holder.addr, small, _list(hs[40], hs[41]));
        uint256 large = _open(holder.addr, auditor.addr);
        euint64[] memory forty = new euint64[](40);
        for (uint256 i = 0; i < 40; ++i) {
            forty[i] = hs[i];
        }
        _add(holder.addr, large, forty);
        vm.startPrank(holder.addr);
        vm.cool(address(sd));
        uint256 a = gasleft();
        sd.cancel(small);
        a -= gasleft();
        vm.cool(address(sd));
        uint256 b = gasleft();
        sd.cancel(large);
        b -= gasleft();
        vm.stopPrank();
        emit log_named_uint("gas for cancel, without the transaction's own cost", b);
        assertEq(a, b);
    }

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

        (address[] memory accounts, bytes32[] memory handles) = _grantsMade();
        assertEq(accounts.length, 4);
        address[4] memory account = [address(sd), address(sd), holder.addr, auditor.addr];
        bytes32[4] memory handle = [running, total, total, total];
        for (uint256 i = 0; i < 4; ++i) {
            assertEq(accounts[i], account[i], "account");
            assertEq(handles[i], handle[i], "handle");
        }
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

    struct Model {
        address auditor;
        uint256 amounts;
        uint8 state; // 0 open, 1 closed, 2 cancelled
    }

    Model[] m; // number 0 is not used, like the contract's IDs
    euint64[] eight;

    /// Any order of open, add, close, cancel and disclose, for two auditors and eight payments. Each call must succeed
    /// or fail as a small model says. At the end, the totals each auditor got never share a payment and never hold
    /// fewer than two, and nobody can read a payment or a total that was not closed.
    /// forge-config: default.fuzz.runs = 96
    function testFuzz_anyOrderOfCalls(uint256 seed) public {
        (euint64[] memory hs,) = _payments(8);
        _allowAll(holder.addr, hs);
        eight = hs;
        m.push();
        for (uint256 step = 0; step < 24; ++step) {
            resetHCU();
            _step(uint256(keccak256(abi.encode(seed, step))));
        }
        _checkTheEnd();
    }

    function _step(uint256 x) internal {
        uint256 kind = x % 8;
        uint256 mask = (x >> 16) & (x >> 40) & 0xff; // few amounts, so that calls often succeed
        address to = (x >> 8) % 2 == 0 ? auditor.addr : auditor2.addr;
        uint256 id = m.length == 1 ? 0 : 1 + ((x >> 64) % (m.length - 1));
        vm.roll(block.number + ((x >> 72) % 2)); // equal calls in one block give equal handles
        if (kind == 0 || id == 0) {
            _open(holder.addr, to);
            m.push(Model(to, 0, 0));
        } else if (kind < 4) {
            _tryAdd(id, mask);
        } else if (kind == 4) {
            bool ok = m[id].state == 0 && _bits(m[id].amounts) > 1;
            if (_try(abi.encodeCall(sd.close, (id)), ok)) m[id].state = 1;
        } else if (kind == 5) {
            if (_try(abi.encodeCall(sd.cancel, (id)), m[id].state == 0)) m[id].state = 2;
        } else {
            _tryDisclose(to, mask);
        }
    }

    /// Call as the holder. It must work exactly when the model says so.
    function _try(bytes memory data, bool ok) internal returns (bool done) {
        vm.prank(holder.addr);
        (done,) = address(sd).call(data);
        assertEq(done, ok, "not what the model says");
    }

    function _tryAdd(uint256 id, uint256 mask) internal {
        bool ok = m[id].state == 0 && mask != 0 && _taken(m[id].auditor) & mask == 0;
        if (_try(abi.encodeCall(sd.add, (id, _pick(eight, mask))), ok)) m[id].amounts |= mask;
    }

    function _tryDisclose(address to, uint256 mask) internal {
        bool ok = _bits(mask) > 1 && _taken(to) & mask == 0;
        ScopedDisclosure.Direction dir = ScopedDisclosure.Direction.In;
        bytes memory data = abi.encodeCall(sd.disclose, (to, address(token), dir, 1, 999, "", _pick(eight, mask)));
        if (_try(data, ok)) m.push(Model(to, mask, 1));
    }

    function _checkTheEnd() internal view {
        address[2] memory to = [auditor.addr, auditor2.addr];
        for (uint256 k = 0; k < 2; ++k) {
            uint256 seen;
            for (uint256 i = 1; i < m.length; ++i) {
                if (m[i].amounts == 0) continue; // nothing added, so there is no total to read
                bool readable = acl.persistAllowed(euint64.unwrap(_total(i)), to[k]);
                if (m[i].auditor != to[k] || m[i].state != 1) {
                    // Only if this auditor also got a closed total of the very same payments, made in the same block.
                    if (readable) assertTrue(_hasTheSame(i, to[k]), "a total that was not closed is readable");
                    continue;
                }
                assertTrue(readable);
                assertGe(_bits(m[i].amounts), 2);
                assertEq(seen & m[i].amounts, 0, "two totals share a payment");
                seen |= m[i].amounts;
            }
            for (uint256 i = 0; i < 8; ++i) {
                assertFalse(acl.persistAllowed(euint64.unwrap(eight[i]), to[k]), "a payment is readable");
            }
        }
    }

    function _hasTheSame(uint256 i, address to) internal view returns (bool) {
        for (uint256 j = 1; j < m.length; ++j) {
            if (m[j].state == 1 && m[j].auditor == to && euint64.unwrap(_total(j)) == euint64.unwrap(_total(i))) {
                return m[j].amounts == m[i].amounts;
            }
        }
        return false;
    }

    function _taken(address to) internal view returns (uint256 mask) {
        for (uint256 i = 1; i < m.length; ++i) {
            if (m[i].auditor == to && m[i].state != 2) mask |= m[i].amounts;
        }
    }

    function _bits(uint256 mask) internal pure returns (uint256 n) {
        for (; mask != 0; mask &= mask - 1) {
            ++n;
        }
    }
}
