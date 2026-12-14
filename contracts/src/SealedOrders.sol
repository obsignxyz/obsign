// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20, IUniswapV3Pool, IUniswapV3Factory} from "./Interfaces.sol";

/// @title SealedOrders
/// @notice Sealed limit and take-profit orders for Robinhood Chain stock tokens.
///         On-chain an order is only a commitment `keccak256(terms, salt)` plus a ciphertext of those terms, sealed in the
///         browser with hybrid ML-KEM-768 + X25519 to the keeper's public key. The ciphertext is only emitted in an event;
///         this contract never reads it. A fill must present the exact plaintext behind the commitment: the swap goes
///         through the Uniswap V3 pool named in the terms, the output must reach the sealed `minOut` after the 10 bps
///         fee, and the proceeds go to the order owner. Whoever submits the fill cannot change price, size or recipient.
///         The owner can cancel at any time, withdraw at any time, or reveal the terms so anyone can fill.
/// @dev    Deposits are a per-user balance per token, not per order, so a single order's size is not visible until it
///         fills. A fill that finds too little balance reverts (the order stays open).
contract SealedOrders {
    enum Status {
        None,
        Open,
        Filled,
        Cancelled
    }

    /// @notice The sealed terms. `kind` is 0 limit buy, 1 limit sell, 2 take-profit; all three settle as one exact-input
    ///         swap whose output must be at least `minOut` after the fee.
    struct Terms {
        address owner;
        address pool;
        address tokenIn;
        address tokenOut;
        uint256 amountIn;
        uint256 minOut;
        uint64 expiry;
        uint8 kind;
    }

    struct Order {
        address owner;
        uint64 expiry;
        Status status;
        bool revealed;
        bytes32 commitment;
    }

    uint256 public constant FEE_BPS = 10;
    uint160 internal constant MIN_SQRT_RATIO_PLUS_ONE = 4295128740;
    uint160 internal constant MAX_SQRT_RATIO_MINUS_ONE = 1461446703485210103287273052203988822378723970341;
    uint256 public constant MAX_CIPHERTEXT = 4096;

    IUniswapV3Factory public immutable factory;
    address public immutable reserve;

    mapping(address user => mapping(address token => uint256)) public balanceOf;
    Order[] internal _orders;

    address private transient _activePool; // the only pool allowed to call the swap callback, set only during a fill
    uint256 private transient _spent; // input the pool actually took in the current fill
    bool private transient _locked;

    event Deposited(address indexed user, address indexed token, uint256 amount);
    event Withdrawn(address indexed user, address indexed token, uint256 amount);
    event Placed(uint256 indexed id, address indexed owner, bytes32 commitment, uint64 expiry, bytes ciphertext);
    event Cancelled(uint256 indexed id);
    event Revealed(uint256 indexed id, Terms terms, bytes32 salt);
    event Filled(uint256 indexed id, address indexed filler, address tokenIn, address tokenOut, uint256 amountIn, uint256 amountOut, uint256 fee);

    error NotOwner();
    error NotOpen();
    error Expired();
    error BadCommitment();
    error BadPool();
    error BadToken();
    error InsufficientBalance();
    error LimitNotMet(uint256 out, uint256 minOut);
    error BadCallback();
    error Reentrant();
    error CiphertextTooLong();
    error ZeroAmount();
    error TransferFailed();

    modifier nonReentrant() {
        if (_locked) revert Reentrant();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(IUniswapV3Factory factory_, address reserve_) {
        factory = factory_;
        reserve = reserve_;
    }

    // ------------------------------------------------------------------ balances

    function deposit(address token, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 before = IERC20(token).balanceOf(address(this));
        _pull(token, msg.sender, amount);
        uint256 got = IERC20(token).balanceOf(address(this)) - before;
        balanceOf[msg.sender][token] += got;
        emit Deposited(msg.sender, token, got);
    }

    /// @notice Withdraw any amount of your balance at any time. Open orders are not locked; an order whose balance is gone
    ///         simply cannot fill.
    function withdraw(address token, uint256 amount) external nonReentrant {
        uint256 bal = balanceOf[msg.sender][token];
        if (amount > bal) revert InsufficientBalance();
        balanceOf[msg.sender][token] = bal - amount;
        _push(token, msg.sender, amount);
        emit Withdrawn(msg.sender, token, amount);
    }

    // ------------------------------------------------------------------ orders

    function place(bytes32 commitment, bytes calldata ciphertext, uint64 expiry) external returns (uint256 id) {
        if (ciphertext.length > MAX_CIPHERTEXT) revert CiphertextTooLong();
        if (expiry <= block.timestamp) revert Expired();
        id = _orders.length;
        _orders.push(Order({owner: msg.sender, expiry: expiry, status: Status.Open, revealed: false, commitment: commitment}));
        emit Placed(id, msg.sender, commitment, expiry, ciphertext);
    }

    function cancel(uint256 id) external {
        Order storage o = _orders[id];
        if (o.owner != msg.sender) revert NotOwner();
        if (o.status != Status.Open) revert NotOpen();
        o.status = Status.Cancelled;
        emit Cancelled(id);
    }

    /// @notice Publish the plaintext terms so any keeper can fill. Only the owner can reveal.
    function reveal(uint256 id, Terms calldata t, bytes32 salt) external {
        Order storage o = _orders[id];
        if (o.owner != msg.sender) revert NotOwner();
        if (o.status != Status.Open) revert NotOpen();
        if (commit(t, salt) != o.commitment) revert BadCommitment();
        o.revealed = true;
        emit Revealed(id, t, salt);
    }

    /// @notice Fill an open order with its exact sealed terms. Anyone holding the plaintext may call this; the terms decide
    ///         everything that matters, so the caller cannot do anything except fill or not fill.
    function fill(uint256 id, Terms calldata t, bytes32 salt) external nonReentrant returns (uint256 net) {
        Order storage o = _orders[id];
        if (o.status != Status.Open) revert NotOpen();
        if (block.timestamp > o.expiry) revert Expired();
        if (t.owner != o.owner || t.expiry != o.expiry || commit(t, salt) != o.commitment) revert BadCommitment();

        uint256 bal = balanceOf[t.owner][t.tokenIn];
        if (bal < t.amountIn || t.amountIn == 0) revert InsufficientBalance();
        balanceOf[t.owner][t.tokenIn] = bal - t.amountIn;
        o.status = Status.Filled;

        uint256 out = _swap(t);
        uint256 fee = (out * FEE_BPS) / 10_000;
        net = out - fee;
        if (net < t.minOut) revert LimitNotMet(net, t.minOut);
        // Exact input: the pool takes all of amountIn unless it runs out of liquidity first. Unspent input goes back to the
        // owner's balance so nothing is stranded; the minOut check above still holds for what was swapped.
        uint256 spent = _spent;
        if (spent < t.amountIn) balanceOf[t.owner][t.tokenIn] += t.amountIn - spent;
        _push(t.tokenOut, reserve, fee);
        _push(t.tokenOut, t.owner, net);
        emit Filled(id, msg.sender, t.tokenIn, t.tokenOut, spent, net, fee);
    }

    /// @dev One exact-input swap through the pool named in the terms. The pool must be the factory's pool for its own
    ///      token pair and fee, and the terms' tokens must be exactly that pair.
    function _swap(Terms calldata t) internal returns (uint256 out) {
        IUniswapV3Pool pool = IUniswapV3Pool(t.pool);
        address t0 = pool.token0();
        address t1 = pool.token1();
        if (factory.getPool(t0, t1, pool.fee()) != t.pool) revert BadPool();
        bool zeroForOne;
        if (t.tokenIn == t0 && t.tokenOut == t1) zeroForOne = true;
        else if (!(t.tokenIn == t1 && t.tokenOut == t0)) revert BadToken();
        uint256 outBefore = IERC20(t.tokenOut).balanceOf(address(this));
        _activePool = t.pool;
        pool.swap(address(this), zeroForOne, int256(t.amountIn), zeroForOne ? MIN_SQRT_RATIO_PLUS_ONE : MAX_SQRT_RATIO_MINUS_ONE, abi.encode(t.tokenIn));
        _activePool = address(0);
        out = IERC20(t.tokenOut).balanceOf(address(this)) - outBefore;
    }

    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external {
        if (msg.sender != _activePool || _activePool == address(0)) revert BadCallback();
        address tokenIn = abi.decode(data, (address));
        uint256 owed = uint256(amount0Delta > 0 ? amount0Delta : amount1Delta);
        _spent = owed;
        _push(tokenIn, msg.sender, owed);
    }

    // ------------------------------------------------------------------ views

    /// @notice The commitment for a set of terms: bound to this chain and this contract, so it cannot be replayed elsewhere.
    function commit(Terms calldata t, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this), t.owner, t.pool, t.tokenIn, t.tokenOut, t.amountIn, t.minOut, t.expiry, t.kind, salt));
    }

    function orders(uint256 id) external view returns (Order memory) {
        return _orders[id];
    }

    function orderCount() external view returns (uint256) {
        return _orders.length;
    }

    // ------------------------------------------------------------------ token plumbing

    function _pull(address token, address from, uint256 amount) internal {
        (bool ok, bytes memory r) = token.call(abi.encodeWithSelector(IERC20.transferFrom.selector, from, address(this), amount));
        if (!ok || (r.length != 0 && !abi.decode(r, (bool)))) revert TransferFailed();
    }

    function _push(address token, address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok, bytes memory r) = token.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        if (!ok || (r.length != 0 && !abi.decode(r, (bool)))) revert TransferFailed();
    }
}
