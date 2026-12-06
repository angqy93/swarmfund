// Add more demo tokens (each with its own MiniAMM pool) to the existing deployment, so the
// marketplace has a real spread of clean, risky and borderline tokens to research.
// Keeps the marketplace, HCS topic and existing tokens. Safe to re-run: tokens already in
// shared/deployments/hedera-testnet.json are skipped, and the file is saved after every token.
//
//   npm run add-tokens            (≈ 85 HBAR for pools + gas, a few minutes)
const { ethers, network } = require("hardhat");
const { readDeployment, writeDeployment, hashscan } = require("./lib/output.cjs");

const TX = { gasLimit: 1_000_000 };
const DEPLOY = { gasLimit: 4_000_000 };
const SUPPLY = 1_000_000;
const POOL_TOKENS = 100_000; // 10% of supply goes into the pool

// holders: [count, % of supply each]. The deployer keeps whatever is left after the pool and holders.
// Expected risk with agents/src/lib/research.mjs scoring in brackets.
const PROFILES = [
  { symbol: "ORBT", name: "Orbit Credits", mint: false, holders: [9, 10], lockDays: 30, poolHbar: 15, note: "clean [LOW]" },
  { symbol: "KELP", name: "Kelp Finance", mint: false, holders: [6, 12], lockDays: 60, poolHbar: 15, note: "clean, team keeps 18% [LOW]" },
  { symbol: "GHST", name: "Ghost Pool", mint: false, holders: [9, 10], lockDays: 30, poolHbar: 2, note: "clean but thin liquidity [LOW, trade refused on price impact]" },
  { symbol: "WHALE", name: "Whale Index", mint: false, holders: [3, 10], lockDays: 30, poolHbar: 10, note: "one wallet holds 60% [MEDIUM]" },
  { symbol: "RUGR", name: "Rug Runner", mint: false, holders: [9, 10], lockDays: 0, poolHbar: 10, note: "liquidity can be pulled [MEDIUM]" },
  { symbol: "MINTY", name: "Mint Machine", mint: true, holders: [9, 10], lockDays: 30, poolHbar: 10, note: "unlimited minting [MEDIUM]" },
  { symbol: "DAPE", name: "Degen Ape", mint: false, holders: [5, 10], lockDays: 0, poolHbar: 10, note: "40% whale + unlocked pool [MEDIUM]" },
  { symbol: "TPEPE", name: "Turbo Pepe", mint: true, holders: [1, 10], lockDays: 0, poolHbar: 5, note: "mint + 80% whale + unlocked [HIGH]" },
];

async function send(promise, label) {
  const tx = await promise;
  const r = await tx.wait();
  if (r.status !== 1) throw new Error(`${label} failed: ${tx.hash}`);
  return r;
}

async function deploy(name, args) {
  const f = await ethers.getContractFactory(name);
  const c = await f.deploy(...args, DEPLOY);
  await c.waitForDeployment();
  return c;
}

async function addToken(p, units) {
  const [holderCount, pct] = p.holders;
  if (POOL_TOKENS + holderCount * pct * SUPPLY / 100 > SUPPLY) throw new Error(`${p.symbol}: holders exceed supply`);
  const token = await deploy("TestToken", [p.name, p.symbol, units(SUPPLY), p.mint]);
  for (let i = 0; i < holderCount; i++) {
    await send(token.transfer(ethers.Wallet.createRandom().address, units(SUPPLY * pct / 100), TX), `${p.symbol} transfer`);
  }
  const lockedUntil = p.lockDays ? Math.floor(Date.now() / 1000) + p.lockDays * 24 * 3600 : 0;
  const pool = await deploy("MiniAMM", [await token.getAddress(), lockedUntil]);
  await send(token.approve(await pool.getAddress(), units(POOL_TOKENS), TX), `${p.symbol} approve`);
  await send(pool.addLiquidity(units(POOL_TOKENS), { ...TX, value: ethers.parseEther(String(p.poolHbar)) }), `${p.symbol} addLiquidity`);
  return { symbol: p.symbol, name: p.name, token: await token.getAddress(), pool: await pool.getAddress() };
}

async function main() {
  const dep = readDeployment();
  if (!dep?.marketplace) throw new Error("No deployment found: run `npm run deploy` first");
  const [deployer] = await ethers.getSigners();
  const todo = PROFILES.filter((p) => !dep.tokens.some((t) => t.symbol === p.symbol));
  const need = todo.reduce((s, p) => s + p.poolHbar, 0) + todo.length * 3;
  const balance = Number(ethers.formatEther(await ethers.provider.getBalance(deployer.address)));
  console.log(`network ${network.name} · deployer ${deployer.address} · ${balance.toFixed(1)} HBAR · ${todo.length} tokens to add (≈${need} HBAR)`);
  if (!todo.length) return console.log("All tokens already deployed.");
  if (balance < need) throw new Error(`Need ≈${need} HBAR on the deployer (portal.hedera.com faucet)`);

  const units = (n) => ethers.parseUnits(String(n), 18);
  // Older entries have no name: fill them in so the website can show one.
  const NAMES = { EXM: "Example Moon", SAFE: "Safe Coin" };
  dep.tokens = dep.tokens.map((t) => ({ name: NAMES[t.symbol] ?? t.symbol, ...t }));

  for (const p of todo) {
    process.stdout.write(`  ${p.symbol.padEnd(6)} ${p.name.padEnd(14)} ${p.note} … `);
    const t = await addToken(p, units);
    dep.tokens.push(t);
    writeDeployment(dep); // save progress: a re-run continues where this stopped
    console.log(hashscan("contract", t.token));
  }
  console.log(`\n✅ ${dep.tokens.length} tokens live. Commit shared/deployments/hedera-testnet.json + dashboard/config.js and push.`);
}

main().catch((e) => { console.error(`\n❌ ${e.message}`); process.exit(1); });
