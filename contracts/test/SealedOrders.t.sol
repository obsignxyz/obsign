// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {SealedOrders} from "../src/SealedOrders.sol";
import {Reserve} from "../src/Reserve.sol";
import {IUniswapV3Factory} from "../src/Interfaces.sol";
import {MockToken, MockPool, MockFactory, RoguePool} from "./mocks/Mocks.sol";

contract SealedOrdersTest is Test {
    SealedOrders so;
    Reserve reserve;
    MockFactory factory;
    MockToken stock; // token0
    MockToken usdg; // token1, 6 decimals
    MockPool pool;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address keeper = makeAddr("keeper");
    bytes32 constant SALT = keccak256("salt");
    bytes ct = hex"01aabbccdd"; // the contract never reads the ciphertext; any bytes do here

    function setUp() public {
        factory = new MockFactory();
        reserve = new Reserve(address(this));
        so = new SealedOrders(IUniswapV3Factory(address(factory)), address(reserve));
        stock = new MockToken("NVDA", 18);
        usdg = new MockToken("USDG", 6);
        pool = new MockPool(address(stock), address(usdg), 180e6); // 1 stock = 180 USDG
        factory.add(address(pool));
        stock.mint(address(pool), 1_000_000e18);
        usdg.mint(address(pool), 1_000_000_000e6);
        for (uint256 i; i < 2; i++) {
            address u = i == 0 ? alice : bob;
            usdg.mint(u, 100_000e6);
            stock.mint(u, 1_000e18);
            vm.startPrank(u);
            usdg.approve(address(so), type(uint256).max);
            stock.approve(address(so), type(uint256).max);
            vm.stopPrank();
        }
    }

    // ---------------------------------------------------------------- helpers
    function _buy(address owner, uint256 usdIn, uint256 minStockOut) internal view returns (SealedOrders.Terms memory t) {
        t = SealedOrders.Terms(owner, address(pool), address(usdg), address(stock), usdIn, minStockOut, uint64(block.timestamp + 1 days), 0);
    }

    function _sell(address owner, uint256 stockIn, uint256 minUsdOut, uint8 kind) internal view returns (SealedOrders.Terms memory t) {
        t = SealedOrders.Terms(owner, address(pool), address(stock), address(usdg), stockIn, minUsdOut, uint64(block.timestamp + 1 days), kind);
    }

    function _place(SealedOrders.Terms memory t) internal returns (uint256 id) {
        bytes32 c = so.commit(t, SALT);
        vm.prank(t.owner);
        id = so.place(c, ct, t.expiry);
    }

    function _deposit(address u, MockToken tok, uint256 a) internal {
        vm.prank(u);
        so.deposit(address(tok), a);
    }

    // ---------------------------------------------------------------- fills
    function test_LimitBuyFillsAtLimit() public {
        _deposit(alice, usdg, 1_800e6);
        // 1,800 USDG at 180 = 10 NVDA gross, 9.99 net after 10 bps: a limit of exactly 9.99 fills
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9.99e18);
        uint256 id = _place(t);
        vm.prank(keeper);
        uint256 net = so.fill(id, t, SALT);
        assertEq(net, 9.99e18);
        assertEq(stock.balanceOf(alice), 1_000e18 + 9.99e18);
        assertEq(stock.balanceOf(address(reserve)), 0.01e18);
        assertEq(so.balanceOf(alice, address(usdg)), 0);
        assertEq(uint8(so.orders(id).status), uint8(SealedOrders.Status.Filled));
    }

    function test_RefusesWorsePrice() public {
        _deposit(alice, usdg, 1_800e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9.99e18 + 1); // one wei better than the pool gives
        uint256 id = _place(t);
        vm.expectRevert(abi.encodeWithSelector(SealedOrders.LimitNotMet.selector, 9.99e18, 9.99e18 + 1));
        so.fill(id, t, SALT);
        // price moves in the user's favour: now it fills
        pool.setPrice(170e6);
        so.fill(id, t, SALT);
    }

    function test_LimitSellAndTakeProfit() public {
        _deposit(alice, stock, 10e18);
        SealedOrders.Terms memory t = _sell(alice, 5e18, 899.1e6, 1); // 5 x 180 = 900, net 899.1
        uint256 id = _place(t);
        so.fill(id, t, SALT);
        SealedOrders.Terms memory tp = _sell(alice, 5e18, 999e6, 2); // take profit at 200
        tp.expiry += 1; // different terms, different commitment
        uint256 id2 = _place(tp);
        vm.expectRevert();
        so.fill(id2, tp, SALT);
        pool.setPrice(200e6);
        uint256 before = usdg.balanceOf(alice);
        so.fill(id2, tp, SALT);
        assertEq(usdg.balanceOf(alice) - before, 999e6);
    }

    function test_RefusesChangedTerms() public {
        _deposit(alice, usdg, 5_000e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9e18);
        uint256 id = _place(t);
        SealedOrders.Terms memory x;

        x = _buy(alice, 1_800e6, 9e18); x.minOut = 1; // keeper tries a worse price
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, x, SALT);

        x = _buy(alice, 1_800e6, 9e18); x.amountIn = 5_000e6; // bigger size
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, x, SALT);

        x = _buy(alice, 1_800e6, 9e18); x.owner = keeper; // different recipient
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, x, SALT);

        vm.expectRevert(SealedOrders.BadCommitment.selector); // wrong salt
        so.fill(id, t, bytes32(uint256(SALT) ^ 1));

        so.fill(id, t, SALT);
    }

    function test_OneByteChangeRevertsFuzz(uint8 field, uint256 delta) public {
        delta = bound(delta, 1, type(uint64).max);
        _deposit(alice, usdg, 5_000e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9e18);
        uint256 id = _place(t);
        field = field % 3;
        if (field == 0) t.amountIn += delta;
        else if (field == 1) t.minOut = delta % t.minOut;
        else t.kind = uint8(1 + (delta % 2));
        vm.expectRevert(SealedOrders.BadCommitment.selector);
        so.fill(id, t, SALT);
    }

    function test_CancelAndWithdrawAnytime() public {
        _deposit(alice, usdg, 1_800e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9e18);
        uint256 id = _place(t);
        vm.prank(bob);
        vm.expectRevert(SealedOrders.NotOwner.selector);
        so.cancel(id);
        vm.prank(alice);
        so.cancel(id);
        vm.expectRevert(SealedOrders.NotOpen.selector);
        so.fill(id, t, SALT);
        vm.prank(alice);
        so.withdraw(address(usdg), 1_800e6);
        assertEq(usdg.balanceOf(alice), 100_000e6);
    }

    function test_WithdrawWithOpenOrderMakesFillRevert() public {
        _deposit(alice, usdg, 1_800e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9e18);
        uint256 id = _place(t);
        vm.prank(alice);
        so.withdraw(address(usdg), 1);
        vm.expectRevert(SealedOrders.InsufficientBalance.selector);
        so.fill(id, t, SALT);
    }

    function test_RevealThenAnyoneFills() public {
        _deposit(alice, usdg, 1_800e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9e18);
        uint256 id = _place(t);
        vm.prank(bob);
        vm.expectRevert(SealedOrders.NotOwner.selector);
        so.reveal(id, t, SALT);
        vm.prank(alice);
        so.reveal(id, t, SALT);
        assertTrue(so.orders(id).revealed);
        address stranger = makeAddr("stranger");
        vm.prank(stranger);
        so.fill(id, t, SALT);
        assertEq(stock.balanceOf(alice), 1_000e18 + 9.99e18);
        assertEq(stock.balanceOf(stranger), 0);
    }

    function test_Expiry() public {
        _deposit(alice, usdg, 1_800e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9e18);
        uint256 id = _place(t);
        vm.warp(t.expiry + 1);
        vm.expectRevert(SealedOrders.Expired.selector);
        so.fill(id, t, SALT);
        vm.prank(alice);
        vm.expectRevert(SealedOrders.Expired.selector);
        so.place(bytes32(0), ct, uint64(block.timestamp));
    }

    function test_PartialLiquidityRefundsUnspent() public {
        _deposit(alice, usdg, 1_800e6);
        pool.setCap(900e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 4.995e18);
        uint256 id = _place(t);
        so.fill(id, t, SALT);
        assertEq(so.balanceOf(alice, address(usdg)), 900e6);
    }

    function test_BalanceIsPerUserNotPerOrder() public {
        _deposit(alice, usdg, 3_600e6);
        SealedOrders.Terms memory a = _buy(alice, 1_800e6, 9e18);
        SealedOrders.Terms memory b = _buy(alice, 1_800e6, 9e18);
        b.expiry += 7;
        uint256 ia = _place(a);
        uint256 ib = _place(b);
        so.fill(ia, a, SALT);
        so.fill(ib, b, SALT);
        assertEq(so.balanceOf(alice, address(usdg)), 0);
    }

    function test_RejectsUnregisteredPool() public {
        MockPool fake = new MockPool(address(stock), address(usdg), 1e6);
        _deposit(alice, usdg, 1_800e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 0);
        t.pool = address(fake);
        uint256 id = _place(t);
        vm.expectRevert(SealedOrders.BadPool.selector);
        so.fill(id, t, SALT);
    }

    function test_RejectsWrongToken() public {
        _deposit(alice, usdg, 1_800e6);
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 0);
        t.tokenOut = address(usdg);
        uint256 id = _place(t);
        vm.expectRevert(SealedOrders.BadToken.selector);
        so.fill(id, t, SALT);
    }

    function test_CallbackOnlyDuringFill() public {
        _deposit(alice, usdg, 1_800e6);
        RoguePool r = new RoguePool(address(stock), address(usdg));
        vm.expectRevert(SealedOrders.BadCallback.selector);
        r.poke(address(so), address(usdg), 1_800e6);
        vm.expectRevert(SealedOrders.BadCallback.selector);
        so.uniswapV3SwapCallback(1, 0, abi.encode(address(usdg)));
    }

    function test_CommitBindsChainAndContract() public {
        SealedOrders.Terms memory t = _buy(alice, 1_800e6, 9e18);
        bytes32 c1 = so.commit(t, SALT);
        SealedOrders other = new SealedOrders(IUniswapV3Factory(address(factory)), address(reserve));
        assertTrue(other.commit(t, SALT) != c1);
        vm.chainId(1);
        assertTrue(so.commit(t, SALT) != c1);
    }

    /// Same vector as test/crypto.test.mjs: the browser and the contract compute the same commitment.
    function test_CommitmentVectorMatchesBrowser() public {
        vm.chainId(4663);
        address at = 0x0000000000000000000000000000000000005EA1;
        deployCodeTo("SealedOrders.sol:SealedOrders", abi.encode(address(factory), address(reserve)), at);
        SealedOrders.Terms memory t = SealedOrders.Terms(
            0x00000000000000000000000000000000000A11cE,
            0x1111111111111111111111111111111111111111,
            0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168,
            0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC,
            1_800_000_000,
            9_990_000_000_000_000_000,
            1_800_000_000,
            0
        );
        bytes32 salt = 0x0101010101010101010101010101010101010101010101010101010101010101;
        assertEq(SealedOrders(at).commit(t, salt), 0x93a50c22aac895ff77fffa56f96bff967986cc55f4de062cfe1cb60de26980e1);
    }

    function test_CiphertextLimit() public {
        vm.expectRevert(SealedOrders.CiphertextTooLong.selector);
        so.place(bytes32(0), new bytes(4097), uint64(block.timestamp + 1));
    }

    function test_DepositWithdrawRoundTrip(uint96 a) public {
        vm.assume(a > 0 && a <= 100_000e6);
        _deposit(alice, usdg, a);
        assertEq(so.balanceOf(alice, address(usdg)), a);
        vm.prank(alice);
        so.withdraw(address(usdg), a);
        assertEq(usdg.balanceOf(alice), 100_000e6);
    }

    function test_ReserveLockedUntilBuybackSet() public {
        vm.expectRevert(Reserve.NoBuyback.selector);
        reserve.sweep(address(usdg));
        vm.prank(alice);
        vm.expectRevert(Reserve.NotSteward.selector);
        reserve.setBuyback(alice);
    }
}
