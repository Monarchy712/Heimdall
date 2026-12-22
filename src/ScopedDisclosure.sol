// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Show an auditor the total of some payments, and none of the payments
/// @notice The holder opens a disclosure for one auditor, adds encrypted transfer amounts in batches, and closes it.
/// Closing gives the auditor and the holder access to the total. Nothing can change after that.
/// @dev What a total can still tell the auditor is written down in docs/SPEC.md. In short: this contract refuses every
/// amount that would let the auditor subtract their way to a single payment, as far as it can see on chain.
///
/// The contract has no owner, no upgrade and no delegatecall. No function takes a handle together with an account, so
/// nobody can use it to pass on access. It does keep permanent access to the amounts it was given.
contract ScopedDisclosure is ZamaMultiChainConfig {
    enum Direction {
        In,
        Out
    }

    struct Disclosure {
        address holder;
        uint64 count;
        bool closed;
        address auditor;
        address token;
        /// a running total that only this contract can use, until the disclosure is closed
        euint64 total;
    }

    /// @notice Everything in this event is public, `label` included. Never put anything secret in it.
    event Opened(
        uint256 indexed id,
        address indexed holder,
        address indexed auditor,
        address token,
        Direction direction,
        uint256 firstBlock,
        uint256 lastBlock,
        bytes32 label
    );
    event Added(uint256 indexed id, euint64[] amounts);
    event Closed(uint256 indexed id, euint64 total, uint256 count);

    error BadAuditor(address auditor);
    error BadPeriod(uint256 firstBlock, uint256 lastBlock);
    error NotYourDisclosure(uint256 id);
    error AlreadyClosed(uint256 id);
    error NoAmounts();
    error TooFewAmounts(uint256 count);
    error EmptyAmount();
    error AmountRepeated(euint64 amount);
    error AmountUsedBefore(euint64 amount, uint256 id);
    error AmountIsATotal(euint64 amount);
    error AmountIsPublic(euint64 amount);
    error HolderCannotRead(euint64 amount);
    error AuditorCanRead(euint64 amount);
    error AuditorIsDelegate(address delegator, address contractAddress);

    /// The ACL's address for "every contract" (WILDCARD_DELEGATION_ADDRESS on the deployed ACL).
    address private constant EVERY_CONTRACT = address(type(uint160).max);

    /// @notice Number of disclosures ever opened. The first one has ID 1.
    uint256 public count;
    mapping(uint256 id => Disclosure) public disclosures;
    /// @notice The disclosure in which a holder used an amount for an auditor, or 0. The key is
    /// keccak256(abi.encode(holder, auditor, amount)): per holder, so the other side of a payment cannot block it.
    mapping(bytes32 key => uint256 id) public usedIn;
    /// @notice True for every total this contract has given to an auditor.
    mapping(euint64 amount => bool) public isTotal;

    /// @notice Start a disclosure for `auditor` about transfers of `token` to or from the caller.
    /// @param firstBlock First block of the period.
    /// @param lastBlock Last block of the period. It must be over, or later payments would be missing from the total.
    /// @param label Public text. Never put anything secret in it.
    function open(
        address auditor,
        address token,
        Direction direction,
        uint256 firstBlock,
        uint256 lastBlock,
        bytes32 label
    ) external returns (uint256 id) {
        if (auditor == address(0) || auditor == msg.sender) revert BadAuditor(auditor);
        if (firstBlock > lastBlock || lastBlock >= block.number) revert BadPeriod(firstBlock, lastBlock);
        id = ++count;
        Disclosure storage d = disclosures[id];
        d.holder = msg.sender;
        d.auditor = auditor;
        d.token = token;
        emit Opened(id, msg.sender, auditor, token, direction, firstBlock, lastBlock, label);
    }

    /// @notice Add encrypted amounts to the running total. Only this contract can use the running total.
    /// @dev The holder must first call ACL.allow(amount, address(this)) for each amount.
    function add(uint256 id, euint64[] calldata amounts) external {
        Disclosure storage d = _mine(id);
        address auditor = d.auditor;
        uint256 n = amounts.length;
        if (n == 0) revert NoAmounts();
        _requireNoDelegation(msg.sender, auditor, d.token);

        euint64[] memory v = new euint64[](n + 1);
        for (uint256 i = 0; i < n; ++i) {
            euint64 amount = amounts[i];
            if (euint64.unwrap(amount) == 0) revert EmptyAmount();
            // An old total plus one new payment would give that payment away.
            if (isTotal[amount]) revert AmountIsATotal(amount);
            // Without this, anyone could disclose somebody else's payments.
            if (!FHE.isSenderAllowed(amount)) revert HolderCannotRead(amount);
            // An amount the auditor knows can be subtracted from the total.
            if (FHE.isPubliclyDecryptable(amount)) revert AmountIsPublic(amount);
            if (FHE.isAllowed(amount, auditor)) revert AuditorCanRead(amount);
            // Two totals that share amounts can be subtracted from each other.
            bytes32 key = keccak256(abi.encode(msg.sender, auditor, amount));
            uint256 before = usedIn[key];
            if (before == id) revert AmountRepeated(amount);
            if (before != 0) revert AmountUsedBefore(amount, before);
            usedIn[key] = id;
            v[i] = amount;
        }
        // Starting from an encrypted 0 makes every running total a new value, never the first amount itself.
        v[n] = d.count == 0 ? FHE.asEuint64(0) : d.total;
        d.count += uint64(n);
        d.total = _sum(v);
        FHE.allowThis(d.total);
        emit Added(id, amounts);
    }

    /// @notice Give the auditor and the caller access to the total. The disclosure can never change again.
    function close(uint256 id) external {
        Disclosure storage d = _mine(id);
        uint256 n = d.count;
        if (n < 2) revert TooFewAmounts(n); // the total of one payment is that payment
        _requireNoDelegation(msg.sender, d.auditor, d.token);
        euint64 total = d.total;
        d.closed = true;
        isTotal[total] = true;
        FHE.allow(total, msg.sender);
        FHE.allow(total, d.auditor);
        emit Closed(id, total, n);
    }

    function _mine(uint256 id) private view returns (Disclosure storage d) {
        d = disclosures[id];
        if (d.holder != msg.sender) revert NotYourDisclosure(id);
        if (d.closed) revert AlreadyClosed(id);
    }

    /// @dev A delegate reads whatever its delegator can read. The holder may have delegated for the token, for this
    /// contract (which is allowed on every amount added), or for every contract. The token may have done so itself.
    function _requireNoDelegation(address holder, address auditor, address token) private view {
        _requireNone(holder, auditor, token);
        _requireNone(holder, auditor, address(this));
        _requireNone(holder, auditor, EVERY_CONTRACT);
        _requireNone(token, auditor, address(this));
        _requireNone(token, auditor, EVERY_CONTRACT);
    }

    function _requireNone(address delegator, address auditor, address contractAddress) private view {
        if (FHE.getDelegatedUserDecryptionExpirationDate(delegator, auditor, contractAddress) > block.timestamp) {
            revert AuditorIsDelegate(delegator, contractAddress);
        }
    }

    /// @dev Add neighbours until one value is left. The chain of additions is only log2(n) deep, which the depth limit
    /// of the FHE coprocessor needs. The result wraps around at 2^64, like every encrypted 64-bit addition.
    function _sum(euint64[] memory v) private returns (euint64) {
        uint256 n = v.length;
        while (n > 1) {
            uint256 half = n / 2;
            for (uint256 i = 0; i < half; ++i) {
                v[i] = FHE.add(v[2 * i], v[2 * i + 1]);
            }
            if (n % 2 == 1) v[half] = v[n - 1];
            n = half + (n % 2);
        }
        return v[0];
    }
}
