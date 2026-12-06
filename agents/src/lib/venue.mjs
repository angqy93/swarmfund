// DEX execution on Hedera testnet, against the MiniAMM pools deployed by
// scripts/deploy-hedera.cjs (constant-product, 0.3% fee, slippage + deadline protection).
// SaucerSwap is NOT integrated yet: testnet pools often lack liquidity. If you add it,
// keep the same marketSnapshot/executeSwap interface so the guardrails still apply.
import { ethers } from "ethers";
import { loadAbi, tinybarToWeibar, hbarToTinybar } from "./config.mjs";

export async function marketSnapshot({ provider, pool, tradeSizeHbar }) {
  const p = new ethers.Contract(pool, loadAbi("MiniAMM"), provider);
  const [rn, rt] = await Promise.all([p.reserveNative(), p.reserveToken()]);
  const amountIn = hbarToTinybar(tradeSizeHbar);
  const expectedOut = rn > 0n && rt > 0n ? await p.quoteNativeForToken(amountIn) : 0n;
  // price impact vs. spot price (bps)
  const spotOut = rn > 0n ? (amountIn * rt) / rn : 0n;
  const priceImpactBps = spotOut > 0n ? Number(((spotOut - expectedOut) * 10_000n) / spotOut) : 10_000;
  return {
    pool,
    liquidityHbar: Number(rn) / 1e8,
    tradeSizeHbar,
    amountInTinybar: amountIn.toString(),
    expectedOut: expectedOut.toString(),
    priceImpactBps,
    quotedAt: new Date().toISOString(),
  };
}

export async function executeSwap({ wallet, pool, market, maxSlippageBps }) {
  const p = new ethers.Contract(pool, loadAbi("MiniAMM"), wallet);
  const expected = BigInt(market.expectedOut);
  const minOut = (expected * BigInt(10_000 - maxSlippageBps)) / 10_000n;
  const deadline = Math.floor(Date.now() / 1000) + 300;
  const tx = await p.swapExactNativeForTokens(minOut, deadline, {
    value: tinybarToWeibar(market.amountInTinybar),
    gasLimit: 300_000,
  });
  const receipt = await tx.wait();
  if (receipt.status !== 1) throw new Error(`swap reverted: ${tx.hash}`);
  return { txHash: tx.hash, minOut: minOut.toString(), block: receipt.blockNumber };
}
