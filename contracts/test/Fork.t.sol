// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test, console} from "forge-std/Test.sol";
import {SealedOrders} from "../src/SealedOrders.sol";
import {Reserve} from "../src/Reserve.sol";
import {IERC20, IUniswapV3Factory, IUniswapV3Pool} from "../src/Interfaces.sol";

/// Swaps once through a real pool so a test can learn the exact output for an input (then the state is rolled back).
contract Probe {
    address pool;

    function measure(address p, address tokenIn, uint256 amountIn) external returns (uint256 out) {
        pool = p;
        bool z = IUniswapV3Pool(p).token0() == tokenIn;
        (int256 a0, int256 a1) = IUniswapV3Pool(p).swap(address(this), z, int256(amountIn), z ? 4295128740 : 1461446703485210103287273052203988822378723970341, abi.encode(tokenIn));
        out = uint256(-(z ? a1 : a0));
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata d) external {
        require(msg.sender == pool);
        IERC20(abi.decode(d, (address))).transfer(msg.sender, uint256(a0 > 0 ? a0 : a1));
    }
}

/// Runs against a local fork of Robinhood Chain mainnet with the real Uniswap V3 factory, the real stock-token/USDG pools,
/// real USDG and real stock tokens. Start the read-only proxy first: `node scripts/rpc-proxy.mjs 8591`, then
/// `FORK_RPC=http://127.0.0.1:8591 forge test --match-contract Fork`. Skipped when FORK_RPC is not set.
contract ForkTest is Test {
    IUniswapV3Factory constant FACTORY = IUniswapV3Factory(0x1f7d7550B1b028f7571E69A784071F0205FD2EfA);
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    address constant TSLA = 0x322F0929c4625eD5bAd873c95208D54E1c003b2d;
    address constant NVDA_500 = 0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3;
    address constant NVDA_3000 = 0xB944cec30Bd4175855215D767ADC81F39e5f7E2B;
    address constant TSLA_3000 = 0xf4ACdAEEB7022862A763C9B1B885e11191c889E3;

    SealedOrders so;
    Reserve reserve;
    Probe probe;
    address alice = makeAddr("alice");
    address keeper = makeAddr("keeper");
    bytes32 constant SALT = keccak256("fork-salt");
    bool noFork;

    function setUp() public {
        string memory url = vm.envOr("FORK_RPC", string(""));
        if (bytes(url).length == 0) {
            noFork = true;
            return;
        }
        vm.createSelectFork(url);
        reserve = new Reserve(address(this));
        so = new SealedOrders(FACTORY, address(reserve));
        probe = new Probe();
        deal(USDG, alice, 10_000e6);
        deal(USDG, address(probe), 10_000e6);
        deal(TSLA, alice, 10e18);
        deal(TSLA, address(probe), 10e18);
        vm.startPrank(alice);
        IERC20(USDG).approve(address(so), type(uint256).max);
        IERC20(TSLA).approve(address(so), type(uint256).max);
        vm.stopPrank();
        console.log("fork block", block.number);
    }

    function _net(address pool, address tokenIn, uint256 amountIn) internal returns (uint256) {
        uint256 snap = vm.snapshotState();
        uint256 out = probe.measure(pool, tokenIn, amountIn);
        vm.revertToState(snap);
        return out - (out * 10) / 10_000;
    }

    function _order(address pool, address tin, address tout, uint256 amt, uint256 minOut, uint8 kind) internal returns (uint256 id, SealedOrders.Terms memory t) {
        t = SealedOrders.Terms(alice, pool, tin, tout, amt, minOut, uint64(block.timestamp + 1 days), kind);
        bytes memory ct = new bytes(1449); // ciphertext size of a real seal; its bytes are never read on-chain
        bytes32 c = so.commit(t, SALT);
        vm.prank(alice);
        id = so.place(c, ct, t.expiry);
    }

    function test_Fork_NvdaLimitBuyFillsAtTheLimit() public {
        if (noFork) return;
        vm.prank(alice);
        so.deposit(USDG, 500e6);
        uint256 net = _net(NVDA_500, USDG, 500e6);
        (uint256 id, SealedOrders.Terms memory t) = _order(NVDA_500, USDG, NVDA, 500e6, net, 0);
        uint256 before = IERC20(NVDA).balanceOf(alice);
        vm.prank(keeper);
        uint256 got = so.fill(id, t, SALT);
        assertEq(got, net, "fills at exactly the sealed limit");
        assertEq(IERC20(NVDA).balanceOf(alice) - before, net);
        assertGt(IERC20(NVDA).balanceOf(address(reserve)), 0, "10 bps reached the reserve");
        console.log("NVDA bought for 500 USDG (1e18 units):", got);
    }

    function test_Fork_RefusesAWorsePrice() public {
        if (noFork) return;
        vm.prank(alice);
        so.deposit(USDG, 500e6);
        uint256 net = _net(NVDA_500, USDG, 500e6);
        (uint256 id, SealedOrders.Terms memory t) = _order(NVDA_500, USDG, NVDA, 500e6, net + 1, 0);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SealedOrders.LimitNotMet.selector, net, net + 1));
        so.fill(id, t, SALT);
        assertEq(so.balanceOf(alice, USDG), 500e6, "balance untouched");
    }

    function test_Fork_RefusesChangedTerms() public {
        if (noFork) return;
        vm.prank(alice);
        so.deposit(USDG, 1_000e6);
        uint256 net = _net(NVDA_500, USDG, 500e6);
        (uint256 id, SealedOrders.Terms memory t) = _order(NVDA_500, USDG, NVDA, 500e6, net, 0);
        SealedOrders.Terms memory x = SealedOrders.Terms(alice, NVDA_3000, USDG, NVDA, 500e6, net, t.expiry, 0); // other pool
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, x, SALT);
        x = SealedOrders.Terms(alice, NVDA_500, USDG, NVDA, 500e6, net / 2, t.expiry, 0); // worse limit
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, x, SALT);
        x = SealedOrders.Terms(alice, NVDA_500, USDG, NVDA, 1_000e6, net, t.expiry, 0); // bigger size
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, x, SALT);
        x = SealedOrders.Terms(keeper, NVDA_500, USDG, NVDA, 500e6, net, t.expiry, 0); // other recipient
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, x, SALT);
        so.fill(id, t, SALT);
    }

    function test_Fork_TslaTakeProfitSell() public {
        if (noFork) return;
        vm.prank(alice);
        so.deposit(TSLA, 1e18);
        uint256 net = _net(TSLA_3000, TSLA, 0.5e18);
        (uint256 id, SealedOrders.Terms memory t) = _order(TSLA_3000, TSLA, USDG, 0.5e18, net, 2);
        uint256 before = IERC20(USDG).balanceOf(alice);
        so.fill(id, t, SALT);
        assertEq(IERC20(USDG).balanceOf(alice) - before, net);
        assertEq(so.balanceOf(alice, TSLA), 0.5e18);
        console.log("USDG for 0.5 TSLA (1e6 units):", net);
    }

    function test_Fork_CancelThenWithdraw() public {
        if (noFork) return;
        vm.prank(alice);
        so.deposit(USDG, 500e6);
        (uint256 id, SealedOrders.Terms memory t) = _order(NVDA_500, USDG, NVDA, 500e6, 1, 0);
        vm.startPrank(alice);
        so.cancel(id);
        so.withdraw(USDG, 500e6);
        vm.stopPrank();
        vm.expectRevert(SealedOrders.NotOpen.selector);
        so.fill(id, t, SALT);
        assertEq(IERC20(USDG).balanceOf(alice), 10_000e6);
    }

    function test_Fork_RevealThenAnyoneFills() public {
        if (noFork) return;
        vm.prank(alice);
        so.deposit(USDG, 500e6);
        uint256 net = _net(NVDA_500, USDG, 500e6);
        (uint256 id, SealedOrders.Terms memory t) = _order(NVDA_500, USDG, NVDA, 500e6, net, 0);
        vm.prank(alice);
        so.reveal(id, t, SALT);
        vm.prank(makeAddr("any keeper"));
        assertEq(so.fill(id, t, SALT), net);
    }

    function test_Fork_ExpiredOrderCannotFill() public {
        if (noFork) return;
        vm.prank(alice);
        so.deposit(USDG, 500e6);
        (uint256 id, SealedOrders.Terms memory t) = _order(NVDA_500, USDG, NVDA, 500e6, 1, 0);
        vm.warp(t.expiry + 1);
        vm.expectRevert(SealedOrders.Expired.selector);
        so.fill(id, t, SALT);
    }
}
