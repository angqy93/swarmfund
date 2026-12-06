// Task A2 — Deploy SwarmFund to Hedera testnet.
// Run from the repo root:  npm run deploy
//
// Deploys: SwarmFundMarketplace · EXM (risky demo token) · SAFE (clean demo token) · one MiniAMM pool each.
// Writes:  shared/deployments/hedera-testnet.json  +  dashboard/config.js
//
// Hedera units: tx `value` through the JSON-RPC relay is weibar (parseEther("20") = 20 HBAR);
// inside contracts msg.value is tinybar. Pools therefore hold tinybars.
const { ethers, network } = require("hardhat");
const { readDeployment, writeDeployment, hashscan } = require("./lib/output.cjs");

const SUPPLY = ethers.parseUnits("1000000", 18);
const POOL_TOKENS = ethers.parseUnits("100000", 18);
const POOL_HBAR = process.env.POOL_HBAR || "20";
const TX = { gasLimit: 1_000_000 };
const DEPLOY = { gasLimit: 4_000_000 };

async function deploy(name, args) {
  const f = await ethers.getContractFactory(name);
  const c = await f.deploy(...args, DEPLOY);
  await c.waitForDeployment();
  const addr = await c.getAddress();
  console.log(`  ${name.padEnd(22)} ${addr}  ${hashscan("contract", addr)}`);
  return c;
}

async function send(promise, label) {
  const tx = await promise;
  const r = await tx.wait();
  if (r.status !== 1) throw new Error(`${label} failed: ${tx.hash}`);
  return r;
}

async function main() {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("No deployer key: set HEDERA_OPERATOR_EVM_KEY in .env");
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`network ${network.name} · deployer ${deployer.address} · balance ${ethers.formatEther(balance)} HBAR`);
  if (network.name === "hederaTestnet" && balance < ethers.parseEther("100")) {
    throw new Error("Need at least 100 HBAR on the deployer (portal.hedera.com faucet)");
  }

  const previous = readDeployment();
  const deployBlock = await ethers.provider.getBlockNumber();
  // The researcher reads token Transfer logs from this moment (mirror-node timestamp format).
  const deployedAt = `${Math.floor(Date.now() / 1000) - 60}.000000000`;

  console.log("\n1/4 marketplace");
  const market = await deploy("SwarmFundMarketplace", [deployer.address]);

  console.log("\n2/4 tokens");
  const exm = await deploy("TestToken", ["Example Moon", "EXM", SUPPLY, true]);   // mint authority kept
  const safe = await deploy("TestToken", ["Safe Coin", "SAFE", SUPPLY, false]);   // mint renounced

  console.log("\n3/4 holder distribution");
  // SAFE: 8 random holders × 10% → no wallet holds more than ~10% (outside the pool).
  for (let i = 0; i < 8; i++) {
    await send(safe.transfer(ethers.Wallet.createRandom().address, ethers.parseUnits("100000", 18), TX), "SAFE transfer");
  }
  // EXM: two small holders; the deployer keeps ~80% → highly concentrated.
  for (let i = 0; i < 2; i++) {
    await send(exm.transfer(ethers.Wallet.createRandom().address, ethers.parseUnits("50000", 18), TX), "EXM transfer");
  }
  console.log("  SAFE: 8 holders × 10%   EXM: deployer keeps ~80%");

  console.log("\n4/4 pools");
  const lockedUntil = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
  const exmPool = await deploy("MiniAMM", [await exm.getAddress(), 0]);             // unlocked → rug risk
  const safePool = await deploy("MiniAMM", [await safe.getAddress(), lockedUntil]); // locked 30 days
  for (const [tok, pool, sym] of [[exm, exmPool, "EXM"], [safe, safePool, "SAFE"]]) {
    await send(tok.approve(await pool.getAddress(), POOL_TOKENS, TX), `${sym} approve`);
    await send(pool.addLiquidity(POOL_TOKENS, { ...TX, value: ethers.parseEther(POOL_HBAR) }), `${sym} addLiquidity`);
    console.log(`  ${sym} pool: ${POOL_HBAR} HBAR + 100,000 ${sym}`);
  }

  const dep = {
    network: network.name === "hederaTestnet" ? "hedera-testnet" : network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    deployer: deployer.address,
    deployedAt,
    deployBlock,
    marketplace: await market.getAddress(),
    hcsTopic: previous?.hcsTopic ?? null, // keep an existing topic if you redeploy
    tokens: [
      { symbol: "EXM", token: await exm.getAddress(), pool: await exmPool.getAddress() },
      { symbol: "SAFE", token: await safe.getAddress(), pool: await safePool.getAddress() },
    ],
  };
  writeDeployment(dep);
  console.log(`\n✅ Done. Marketplace: ${hashscan("contract", dep.marketplace)}`);
  console.log("Next: npm run setup:agents   then   npm run setup:hcs");
}

main().catch((e) => { console.error(`\n❌ ${e.message}`); process.exit(1); });
