// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Vm} from "forge-std/Vm.sol";
import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {DemoToken} from "../../src/demo/DemoToken.sol";
import {DemoLimitToken} from "../../src/demo/DemoLimitToken.sol";
import {DemoPayouts} from "../../src/demo/DemoPayouts.sol";
import {DemoAirdropToken} from "../../src/demo/DemoAirdropToken.sol";

interface IAclRead {
    function persistAllowed(bytes32 handle, address account) external view returns (bool);
    function getUserDecryptionDelegationExpirationDate(address delegator, address delegate, address contractAddress)
        external
        view
        returns (uint64);
}

/// The planted exposures do what the seeded treasuries say they do.
contract DemoTest is TestFhevm {
    IAclRead acl;
    Account holder;
    Account other;

    function setUp() public override {
        super.setUp();
        acl = IAclRead(ZamaConfig.getCoprocessorConfig().ACLAddress);
        holder = makeAccount("holder");
        other = makeAccount("other");
        vm.warp(1_800_000_000);
    }

    function _can(euint64 h, address a) internal view returns (bool) {
        return acl.persistAllowed(euint64.unwrap(h), a);
    }

    function test_onlyTheDeployerAddsATokenReader() public {
        DemoToken t = new DemoToken();
        vm.prank(other.addr);
        vm.expectRevert(DemoToken.OnlyDeployer.selector);
        t.addReader(other.addr);
        t.addReader(other.addr);
        assertEq(
            acl.getUserDecryptionDelegationExpirationDate(address(t), other.addr, address(type(uint160).max)),
            type(uint64).max
        );
    }

    function test_anExObserverKeepsOldBalancesOnly() public {
        DemoToken t = new DemoToken();
        vm.prank(holder.addr);
        t.setObserver(holder.addr, other.addr);
        t.mint(holder.addr, 5e6);
        euint64 before = t.confidentialBalanceOf(holder.addr);
        vm.prank(holder.addr);
        t.setObserver(holder.addr, address(0));
        t.mint(holder.addr, 7e6);
        assertTrue(_can(before, other.addr));
        assertFalse(_can(t.confidentialBalanceOf(holder.addr), other.addr));
    }

    function test_aLimitedOperatorCannotMoveMoreThanItsLimit() public {
        DemoLimitToken t = new DemoLimitToken();
        t.mint(holder.addr, 100e6);
        (externalEuint64 limit, bytes memory p) = encryptUint64(30e6, address(t), holder.addr);
        vm.prank(holder.addr);
        t.setOperator(other.addr, type(uint48).max, limit, p);
        (bool active, euint64 h) = t.isOperator(holder.addr, other.addr);
        assertTrue(active);
        assertEq(decrypt(h, address(t), other.key), 30e6);
        assertTrue(_can(h, other.addr));

        address shop = makeAddr("shop");
        (externalEuint64 tooMuch, bytes memory p1) = encryptUint64(31e6, address(t), other.addr);
        vm.prank(other.addr);
        t.confidentialTransferFrom(holder.addr, shop, tooMuch, p1);
        assertEq(decrypt(t.confidentialBalanceOf(holder.addr), address(t), holder.key), 100e6);
        (externalEuint64 fits, bytes memory p2) = encryptUint64(20e6, address(t), other.addr);
        vm.prank(other.addr);
        t.confidentialTransferFrom(holder.addr, shop, fits, p2);
        assertEq(decrypt(t.confidentialBalanceOf(holder.addr), address(t), holder.key), 80e6);
        (, h) = t.isOperator(holder.addr, other.addr);
        assertEq(decrypt(h, address(t), other.key), 10e6);
    }

    function test_thePayoutAppKeepsTheAmountAfterItsApprovalEnded() public {
        DemoPayouts app = new DemoPayouts();
        assertTrue(_can(_payThrough(address(app), app.pay), address(app)));
    }

    function test_theAirdropContractKeepsTheAmountAndSendsAToken() public {
        DemoAirdropToken app = new DemoAirdropToken();
        assertTrue(_can(_payThrough(address(app), app.payAndGetAirdrop), address(app)));
        assertEq(decrypt(app.confidentialBalanceOf(holder.addr), address(app), holder.key), 1_000_000);
    }

    /// Pays 9 through an app that is an operator for a minute, and returns the amount the token sent.
    function _payThrough(address app, function(IERC7984, address, externalEuint64, bytes memory) external pay)
        internal
        returns (euint64 sent)
    {
        DemoToken t = new DemoToken();
        t.mint(holder.addr, 100e6);
        (externalEuint64 e, bytes memory p) = encryptUint64(9e6, address(t), app);
        vm.startPrank(holder.addr);
        t.setOperator(app, uint48(block.timestamp + 60));
        vm.recordLogs();
        pay(IERC7984(address(t)), other.addr, e, p);
        vm.stopPrank();
        bytes32 topic = keccak256("ConfidentialTransfer(address,address,bytes32)");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = 0; i < logs.length; ++i) {
            if (logs[i].emitter == address(t) && logs[i].topics[0] == topic) sent = euint64.wrap(logs[i].topics[3]);
        }
        assertEq(decrypt(sent, address(t), holder.key), 9e6);
        vm.warp(block.timestamp + 61);
        assertFalse(t.isOperator(holder.addr, app));
    }
}
