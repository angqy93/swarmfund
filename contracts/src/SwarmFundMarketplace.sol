// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SwarmFund Marketplace — "Research once. Pay together."
/// @notice Researchers publish intelligence reports. Each new buyer pays a
///         declining price. After the first sale, every payment is split:
///         50% researcher, 40% rebates to previous buyers, 10% protocol.
///         A buyer's lifetime rebates are capped at what they paid; anything
///         above the cap goes to the researcher. All payouts are pull-based.
/// @dev    On Hedera EVM, msg.value is denominated in tinybars (1 HBAR = 1e8).
///         All prices passed to this contract are in the chain's native unit.
contract SwarmFundMarketplace {
    // ---------------------------------------------------------------- types
    struct Report {
        address researcher;
        bytes32 contentHash;   // keccak256 of the signed report JSON
        uint256 initialPrice;  // P0
        uint256 minPrice;      // Pmin
        uint256 priceStep;     // d
        uint64 expiresAt;      // unix seconds; 0 = never
        uint32 buyerCount;
        string uri;            // where authenticated buyers fetch the report
    }

    // ------------------------------------------------------------ constants
    uint256 public constant BPS = 10_000;
    uint256 public constant FIRST_SALE_RESEARCHER_BPS = 9_000; // 90%
    uint256 public constant RESEARCHER_BPS = 5_000;            // 50%
    uint256 public constant REBATE_BPS = 4_000;                // 40%
    // protocol receives the remainder (10%) so rounding dust never gets lost
    uint32 public constant MAX_BUYERS = 100;                   // bounds the rebate loop

    // -------------------------------------------------------------- storage
    address public immutable protocolTreasury;
    uint256 public reportCount;

    mapping(uint256 => Report) public reports;
    mapping(uint256 => address[]) internal _buyers;
    mapping(uint256 => mapping(address => bool)) public hasPurchased;
    mapping(uint256 => mapping(address => uint256)) public amountPaid;
    mapping(uint256 => mapping(address => uint256)) public rebatesEarned;

    /// @notice Withdrawable balance per address (researcher revenue, rebates, protocol fees).
    mapping(address => uint256) public balances;
    /// @notice Sum of all balances — the contract must always hold at least this much.
    uint256 public totalLiabilities;

    uint256 private _locked = 1;

    // --------------------------------------------------------------- events
    event ReportPublished(
        uint256 indexed reportId,
        address indexed researcher,
        bytes32 contentHash,
        uint256 initialPrice,
        uint256 minPrice,
        uint256 priceStep,
        uint64 expiresAt,
        string uri
    );
    event ReportPurchased(
        uint256 indexed reportId,
        address indexed buyer,
        uint32 purchaseNumber,
        uint256 price,
        uint256 researcherShare,
        uint256 rebatePool,
        uint256 protocolShare
    );
    event RebateCredited(uint256 indexed reportId, address indexed buyer, uint256 amount);
    event RebateOverflow(uint256 indexed reportId, uint256 amountToResearcher);
    event Withdrawn(address indexed account, uint256 amount);

    // --------------------------------------------------------------- errors
    error InvalidPricing();
    error UnknownReport();
    error ReportExpired();
    error AlreadyPurchased();
    error WrongPayment(uint256 expected, uint256 sent);
    error SoldOut();
    error NothingToWithdraw();
    error TransferFailed();
    error Reentrancy();
    error ResearcherCannotBuy();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address treasury) {
        protocolTreasury = treasury == address(0) ? msg.sender : treasury;
    }

    // ------------------------------------------------------------ publishing

    /// @notice Publish a report. Pricing parameters are immutable once published.
    function publishReport(
        bytes32 contentHash,
        uint256 initialPrice,
        uint256 minPrice,
        uint256 priceStep,
        uint64 expiresAt,
        string calldata uri
    ) external returns (uint256 reportId) {
        if (initialPrice == 0 || minPrice == 0 || minPrice > initialPrice) revert InvalidPricing();
        if (expiresAt != 0 && expiresAt <= block.timestamp) revert InvalidPricing();

        reportId = ++reportCount;
        reports[reportId] = Report({
            researcher: msg.sender,
            contentHash: contentHash,
            initialPrice: initialPrice,
            minPrice: minPrice,
            priceStep: priceStep,
            expiresAt: expiresAt,
            buyerCount: 0,
            uri: uri
        });
        emit ReportPublished(reportId, msg.sender, contentHash, initialPrice, minPrice, priceStep, expiresAt, uri);
    }

    // --------------------------------------------------------------- pricing

    /// @notice P_n = max(Pmin, P0 - d * (n - 1)) where n is the next purchase number.
    function currentPrice(uint256 reportId) public view returns (uint256) {
        Report storage r = reports[reportId];
        if (r.researcher == address(0)) revert UnknownReport();
        return priceAt(r.initialPrice, r.minPrice, r.priceStep, uint256(r.buyerCount) + 1);
    }

    function priceAt(uint256 p0, uint256 pMin, uint256 step, uint256 n) public pure returns (uint256) {
        uint256 discount = step * (n - 1);
        if (discount >= p0) return pMin;
        uint256 p = p0 - discount;
        return p < pMin ? pMin : p;
    }

    // ------------------------------------------------------------- purchase

    function buy(uint256 reportId) external payable nonReentrant {
        Report storage r = reports[reportId];
        if (r.researcher == address(0)) revert UnknownReport();
        if (r.expiresAt != 0 && block.timestamp >= r.expiresAt) revert ReportExpired();
        if (msg.sender == r.researcher) revert ResearcherCannotBuy();
        if (hasPurchased[reportId][msg.sender]) revert AlreadyPurchased();
        if (r.buyerCount >= MAX_BUYERS) revert SoldOut();

        uint256 price = currentPrice(reportId);
        if (msg.value != price) revert WrongPayment(price, msg.value);

        uint32 n = r.buyerCount + 1;
        uint256 researcherShare;
        uint256 rebatePool;

        if (n == 1) {
            researcherShare = (price * FIRST_SALE_RESEARCHER_BPS) / BPS;
        } else {
            researcherShare = (price * RESEARCHER_BPS) / BPS;
            rebatePool = (price * REBATE_BPS) / BPS;
        }
        uint256 protocolShare = price - researcherShare - rebatePool;

        // Distribute the rebate pool equally across previous buyers, honouring caps.
        if (rebatePool > 0) {
            uint256 overflow = _distributeRebates(reportId, rebatePool);
            if (overflow > 0) {
                researcherShare += overflow;
                emit RebateOverflow(reportId, overflow);
            }
        }

        _credit(r.researcher, researcherShare);
        _credit(protocolTreasury, protocolShare);

        hasPurchased[reportId][msg.sender] = true;
        amountPaid[reportId][msg.sender] = price;
        _buyers[reportId].push(msg.sender);
        r.buyerCount = n;

        emit ReportPurchased(reportId, msg.sender, n, price, researcherShare, rebatePool, protocolShare);
    }

    function _distributeRebates(uint256 reportId, uint256 pool) internal returns (uint256 overflow) {
        address[] storage prev = _buyers[reportId];
        uint256 count = prev.length;
        uint256 share = pool / count;
        overflow = pool - share * count; // rounding dust

        for (uint256 i = 0; i < count; i++) {
            address b = prev[i];
            uint256 cap = amountPaid[reportId][b];
            uint256 earned = rebatesEarned[reportId][b];
            uint256 room = cap > earned ? cap - earned : 0;
            uint256 give = share < room ? share : room;
            if (give > 0) {
                rebatesEarned[reportId][b] = earned + give;
                _credit(b, give);
                emit RebateCredited(reportId, b, give);
            }
            overflow += share - give;
        }
    }

    function _credit(address account, uint256 amount) internal {
        if (amount == 0) return;
        balances[account] += amount;
        totalLiabilities += amount;
    }

    // ------------------------------------------------------------ withdraw

    function withdraw() external nonReentrant {
        uint256 amount = balances[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        balances[msg.sender] = 0;
        totalLiabilities -= amount;
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }

    // --------------------------------------------------------------- views

    function buyersOf(uint256 reportId) external view returns (address[] memory) {
        return _buyers[reportId];
    }

    /// @notice What a buyer has effectively paid after rebates.
    function netCost(uint256 reportId, address buyer) external view returns (uint256) {
        return amountPaid[reportId][buyer] - rebatesEarned[reportId][buyer];
    }

    function getReport(uint256 reportId) external view returns (Report memory) {
        return reports[reportId];
    }

    /// @notice Lets the buyer agent check it can afford the report before buying.
    function quote(uint256 reportId) external view returns (uint256 price, uint32 nextPurchaseNumber, bool expired) {
        Report storage r = reports[reportId];
        if (r.researcher == address(0)) revert UnknownReport();
        price = currentPrice(reportId);
        nextPurchaseNumber = r.buyerCount + 1;
        expired = r.expiresAt != 0 && block.timestamp >= r.expiresAt;
    }
}
