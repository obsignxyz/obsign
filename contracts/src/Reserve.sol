// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "./Interfaces.sol";

/// @title Reserve
/// @notice Receives the 10 bps fee from every SealedOrders fill. What the reserve does with it is announced
///         at launch; that contract is not built yet. Until it is, nothing can move funds out of this contract except `sweep` by the
///         `steward`, and only to the buyback contract once it is set (one time, cannot be changed afterwards).
contract Reserve {
    address public immutable steward;
    address public buyback;

    event BuybackSet(address buyback);
    event Swept(address indexed token, uint256 amount, address to);

    error NotSteward();
    error AlreadySet();
    error NoBuyback();

    constructor(address steward_) {
        steward = steward_;
    }

    function setBuyback(address b) external {
        if (msg.sender != steward) revert NotSteward();
        if (buyback != address(0)) revert AlreadySet();
        buyback = b;
        emit BuybackSet(b);
    }

    function sweep(address token) external {
        if (msg.sender != steward) revert NotSteward();
        if (buyback == address(0)) revert NoBuyback();
        uint256 amount = IERC20(token).balanceOf(address(this));
        IERC20(token).transfer(buyback, amount);
        emit Swept(token, amount, buyback);
    }
}
