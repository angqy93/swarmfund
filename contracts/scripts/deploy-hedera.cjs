// =============================================================================
// TODO (Member A · task A2) — Deploy everything to Hedera testnet
// Run:  npm run deploy        (from repo root; needs HEDERA_OPERATOR_EVM_KEY in .env)
// =============================================================================
//
// WHAT THIS SCRIPT MUST DO
//  1. Deploy SwarmFundMarketplace(treasury = deployer address).
//  2. Deploy two demo tokens with TestToken(name, symbol, supply, keepMintAuthority):
//       • EXM  "Example Moon"  1,000,000e18  keepMintAuthority = true   → should score HIGH risk
//       • SAFE "Safe Coin"     1,000,000e18  keepMintAuthority = false  → should score LOW risk
//  3. Holder distribution (the researcher measures this from Transfer events):
//       • EXM:  keep ~90% in the deployer wallet (concentrated)
//       • SAFE: transfer ~10% each to 8 fresh random addresses (distributed)
//  4. Deploy one MiniAMM per token: MiniAMM(token, lockedUntil)
//       • EXM pool:  lockedUntil = 0                  → "unrestricted withdrawal" risk
//       • SAFE pool: lockedUntil = now + 30 days      → locked liquidity
//     Then token.approve(pool, amount) and pool.addLiquidity(amount, { value })
//     with ~20 HBAR + 100,000 tokens each.
//  5. Write shared/deployments/hedera-testnet.json in exactly this shape
//     (see shared/deployments/hedera-testnet.example.json):
//       { network, chainId, deployer, deployedAt, marketplace, hcsTopic: null,
//         tokens: [{ symbol, token, pool }, ...] }
//     deployedAt = mirror-node style timestamp "<unix seconds>.000000000" taken BEFORE
//     deploying the tokens (the researcher reads Transfer logs from that time).
//  6. Write dashboard/config.js:  window.SWARMFUND_CONFIG = { ...same fields, ensNames: [] }
//  7. Print HashScan links: https://hashscan.io/testnet/contract/<address>
//
// HEDERA GOTCHAS
//  • `value` you send through ethers/Hashio is in WEIBAR (1 HBAR = 1e18): use ethers.parseEther("20").
//  • Inside contracts msg.value is TINYBAR (1 HBAR = 1e8). Pools therefore hold tinybars.
//  • Pass an explicit { gasLimit: 3_000_000 } on deployments if estimation fails.
//  • Wait for each tx: `await contract.waitForDeployment()` / `await tx.wait()`.
// =============================================================================

async function main() {
  throw new Error("deploy-hedera.cjs is not implemented yet — see the TODO header (task A2 in TASKS.md)");
}

main().catch((e) => { console.error(e.message); process.exit(1); });
