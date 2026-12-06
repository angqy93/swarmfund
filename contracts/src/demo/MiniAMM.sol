// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20Min {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function balanceOf(address a) external view returns (uint256);
}

/// @notice Fallback venue: a minimal constant-product pool (native coin <-> one ERC-20, 0.3% fee).
///         Used only if no SaucerSwap testnet pool with real liquidity is available.
///         If liquidityLockedUntil is 0 the provider can withdraw everything at any time —
///         the researcher reports this as "unrestricted withdrawal" (a rug-pull risk signal).
contract MiniAMM {
    IERC20Min public immutable token;
    address public immutable provider;
    /// @notice Liquidity cannot be removed before this time (0 = removable any time = rug risk).
    uint64 public immutable liquidityLockedUntil;
    uint256 public reserveNative;
    uint256 public reserveToken;
    bool private _locked;

    event LiquidityAdded(uint256 nativeAmount, uint256 tokenAmount);
    event LiquidityRemoved(uint256 nativeAmount, uint256 tokenAmount);
    event Swap(address indexed trader, bool nativeIn, uint256 amountIn, uint256 amountOut);

    modifier lock() {
        require(!_locked, "locked");
        _locked = true;
        _;
        _locked = false;
    }

    constructor(address _token, uint64 lockedUntil) {
        token = IERC20Min(_token);
        provider = msg.sender;
        liquidityLockedUntil = lockedUntil;
    }

    function addLiquidity(uint256 tokenAmount) external payable lock {
        require(msg.sender == provider, "provider only");
        require(token.transferFrom(msg.sender, address(this), tokenAmount), "transferFrom");
        reserveNative += msg.value;
        reserveToken += tokenAmount;
        emit LiquidityAdded(msg.value, tokenAmount);
    }

    function removeAllLiquidity() external lock {
        require(msg.sender == provider, "provider only");
        require(block.timestamp >= liquidityLockedUntil, "liquidity locked");
        uint256 n = reserveNative;
        uint256 t = reserveToken;
        reserveNative = 0;
        reserveToken = 0;
        require(token.transfer(provider, t), "transfer");
        (bool ok, ) = payable(provider).call{value: n}("");
        require(ok, "native transfer");
        emit LiquidityRemoved(n, t);
    }

    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) public pure returns (uint256) {
        require(amountIn > 0 && reserveIn > 0 && reserveOut > 0, "bad amounts");
        uint256 inWithFee = amountIn * 997;
        return (inWithFee * reserveOut) / (reserveIn * 1000 + inWithFee);
    }

    function quoteNativeForToken(uint256 nativeIn) external view returns (uint256) {
        return getAmountOut(nativeIn, reserveNative, reserveToken);
    }

    /// @notice Swap native coin for tokens with slippage protection and a deadline.
    function swapExactNativeForTokens(uint256 minOut, uint256 deadline) external payable lock returns (uint256 out) {
        require(block.timestamp <= deadline, "expired");
        out = getAmountOut(msg.value, reserveNative, reserveToken);
        require(out >= minOut, "slippage");
        reserveNative += msg.value;
        reserveToken -= out;
        require(token.transfer(msg.sender, out), "transfer");
        emit Swap(msg.sender, true, msg.value, out);
    }
}
