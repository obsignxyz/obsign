// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract MockToken {
    string public name;
    uint8 public decimals;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory n, uint8 d) {
        name = n;
        decimals = d;
    }

    function mint(address to, uint256 a) external {
        balanceOf[to] += a;
    }

    function approve(address s, uint256 a) external returns (bool) {
        allowance[msg.sender][s] = a;
        return true;
    }

    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a;
        balanceOf[to] += a;
        return true;
    }

    function transferFrom(address f, address to, uint256 a) external returns (bool) {
        if (allowance[f][msg.sender] != type(uint256).max) allowance[f][msg.sender] -= a;
        balanceOf[f] -= a;
        balanceOf[to] += a;
        return true;
    }
}

interface ICallback {
    function uniswapV3SwapCallback(int256, int256, bytes calldata) external;
}

/// Constant-price pool: price = token1 per token0 scaled by 1e18. `cap` limits how much input it takes (partial fills).
contract MockPool {
    address public token0;
    address public token1;
    uint24 public fee = 500;
    uint256 public priceE18;
    uint256 public cap = type(uint256).max;

    constructor(address a, address b, uint256 p) {
        token0 = a;
        token1 = b;
        priceE18 = p;
    }

    function setPrice(uint256 p) external {
        priceE18 = p;
    }

    function setCap(uint256 c) external {
        cap = c;
    }

    function slot0() external pure returns (uint160, int24, uint16, uint16, uint16, uint8, bool) {}

    function swap(address to, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data) external returns (int256, int256) {
        uint256 inAmt = uint256(amountSpecified);
        if (inAmt > cap) inAmt = cap;
        uint256 out = zeroForOne ? (inAmt * priceE18) / 1e18 : (inAmt * 1e18) / priceE18;
        address tin = zeroForOne ? token0 : token1;
        address tout = zeroForOne ? token1 : token0;
        MockToken(tout).transfer(to, out);
        uint256 before = MockToken(tin).balanceOf(address(this));
        if (zeroForOne) ICallback(msg.sender).uniswapV3SwapCallback(int256(inAmt), -int256(out), data);
        else ICallback(msg.sender).uniswapV3SwapCallback(-int256(out), int256(inAmt), data);
        require(MockToken(tin).balanceOf(address(this)) >= before + inAmt, "IIA");
        return zeroForOne ? (int256(inAmt), -int256(out)) : (-int256(out), int256(inAmt));
    }
}

contract MockFactory {
    mapping(bytes32 => address) public pools;

    function add(address p) external {
        MockPool m = MockPool(p);
        pools[keccak256(abi.encode(m.token0(), m.token1(), m.fee()))] = p;
        pools[keccak256(abi.encode(m.token1(), m.token0(), m.fee()))] = p;
    }

    function getPool(address a, address b, uint24 f) external view returns (address) {
        return pools[keccak256(abi.encode(a, b, f))];
    }
}

/// A pool that is not registered in the factory and tries to call back with a fake debt.
contract RoguePool {
    address public token0;
    address public token1;
    uint24 public fee = 500;

    constructor(address a, address b) {
        token0 = a;
        token1 = b;
    }

    function poke(address orders, address tokenIn, uint256 amt) external {
        ICallback(orders).uniswapV3SwapCallback(int256(amt), 0, abi.encode(tokenIn));
    }
}
