const { expect } = require("chai");
const { ethers } = require("hardhat");

// Units: 1 "dollar" = 1e6 base units, so the spec's $10 / $4 / $2 model is exact.
const U = 1_000_000n;
const P0 = 10n * U, PMIN = 4n * U, STEP = 2n * U;
const HASH = ethers.keccak256(ethers.toUtf8Bytes("report-1"));

async function deploy() {
  const signers = await ethers.getSigners();
  const [treasury, researcher, ...buyers] = signers;
  const M = await ethers.getContractFactory("SwarmFundMarketplace");
  const m = await M.deploy(treasury.address);
  await m.connect(researcher).publishReport(HASH, P0, PMIN, STEP, 0, "https://researcher.example/reports/1");
  return { m, treasury, researcher, buyers };
}

async function buyAs(m, buyer, id = 1n) {
  const price = await m.currentPrice(id);
  await m.connect(buyer).buy(id, { value: price });
  return price;
}

describe("SwarmFundMarketplace", () => {
  it("prices decline per purchase down to the floor", async () => {
    const { m, buyers } = await deploy();
    const seen = [];
    for (let i = 0; i < 6; i++) seen.push(await buyAs(m, buyers[i]));
    expect(seen).to.deep.equal([10n * U, 8n * U, 6n * U, 4n * U, 4n * U, 4n * U]);
  });

  it("first sale: 90% researcher, 10% protocol, no rebates", async () => {
    const { m, treasury, researcher, buyers } = await deploy();
    await buyAs(m, buyers[0]);
    expect(await m.balances(researcher.address)).to.equal(9n * U);
    expect(await m.balances(treasury.address)).to.equal(1n * U);
    expect(await m.balances(buyers[0].address)).to.equal(0n);
  });

  it("matches the spec's 10-buyer economics", async () => {
    const { m, treasury, researcher, buyers } = await deploy();
    let total = 0n;
    for (let i = 0; i < 10; i++) total += await buyAs(m, buyers[i]);
    expect(total).to.equal(52n * U);

    const researcherRev = await m.balances(researcher.address);
    const protocolRev = await m.balances(treasury.address);
    let rebates = 0n;
    for (let i = 0; i < 10; i++) rebates += await m.rebatesEarned(1n, buyers[i].address);

    // spec: researcher $30.00, rebates $16.80, protocol $5.20 (rounding dust goes to researcher)
    expect(protocolRev).to.equal(5_200_000n);
    expect(researcherRev + rebates).to.equal(46_800_000n);
    expect(researcherRev).to.be.closeTo(30n * U, 100n);
    expect(rebates).to.be.closeTo(16_800_000n, 100n);

    // first buyer's effective cost ≈ $3.47
    const net1 = await m.netCost(1n, buyers[0].address);
    expect(net1).to.be.closeTo(3_473_651n, 100n);

    // the contract always holds exactly what it owes
    expect(await ethers.provider.getBalance(await m.getAddress())).to.equal(await m.totalLiabilities());
  });

  it("caps each buyer's lifetime rebates at what they paid", async () => {
    const { m, researcher, buyers } = await deploy();
    // aggressive pool: a tiny first price, big floor relative to it is impossible, so use a flat price
    const M = m.connect(researcher);
    await M.publishReport(HASH, 1n * U, 1n * U, 0n, 0, "uri"); // flat $1
    for (let i = 0; i < 15; i++) await buyAs(m, buyers[i], 2n);
    for (let i = 0; i < 15; i++) {
      const paid = await m.amountPaid(2n, buyers[i].address);
      const earned = await m.rebatesEarned(2n, buyers[i].address);
      expect(earned).to.be.lte(paid);
    }
  });

  it("rejects wrong payment, double purchase, researcher self-purchase and unknown reports", async () => {
    const { m, researcher, buyers } = await deploy();
    await expect(m.connect(buyers[0]).buy(1n, { value: 1n })).to.be.reverted;
    await buyAs(m, buyers[0]);
    await expect(m.connect(buyers[0]).buy(1n, { value: 8n * U })).to.be.reverted;
    await expect(m.connect(researcher).buy(1n, { value: 8n * U })).to.be.reverted;
    await expect(m.connect(buyers[1]).buy(99n, { value: 1n })).to.be.reverted;
  });

  it("rejects invalid pricing and expired reports", async () => {
    const { m, researcher, buyers } = await deploy();
    await expect(m.connect(researcher).publishReport(HASH, 0, 0, 0, 0, "")).to.be.reverted;
    await expect(m.connect(researcher).publishReport(HASH, 1n, 2n, 0, 0, "")).to.be.reverted;
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    await m.connect(researcher).publishReport(HASH, P0, PMIN, STEP, now + 60, "");
    await ethers.provider.send("evm_increaseTime", [120]);
    await ethers.provider.send("evm_mine", []);
    await expect(m.connect(buyers[0]).buy(2n, { value: P0 })).to.be.reverted;
  });

  it("pays out via pull withdrawals and keeps the books balanced", async () => {
    const { m, treasury, researcher, buyers } = await deploy();
    for (let i = 0; i < 4; i++) await buyAs(m, buyers[i]);
    const addr = await m.getAddress();
    for (const s of [researcher, treasury, buyers[0], buyers[1], buyers[2]]) {
      if ((await m.balances(s.address)) > 0n) await m.connect(s).withdraw();
      expect(await m.balances(s.address)).to.equal(0n);
    }
    expect(await ethers.provider.getBalance(addr)).to.equal(await m.totalLiabilities());
    await expect(m.connect(buyers[3]).withdraw()).to.be.reverted; // last buyer has no rebate yet
  });
});

describe("MiniAMM fallback venue", () => {
  it("swaps native for tokens with slippage protection", async () => {
    const [lp, trader] = await ethers.getSigners();
    const T = await (await ethers.getContractFactory("TestToken")).deploy("Example", "EXM", ethers.parseEther("1000000"), true);
    const A = await (await ethers.getContractFactory("MiniAMM")).deploy(await T.getAddress(), 0);
    await T.approve(await A.getAddress(), ethers.parseEther("500000"));
    await A.addLiquidity(ethers.parseEther("500000"), { value: ethers.parseEther("100") });
    const quote = await A.quoteNativeForToken(ethers.parseEther("1"));
    const deadline = (await ethers.provider.getBlock("latest")).timestamp + 300;
    await expect(A.connect(trader).swapExactNativeForTokens(quote + 1n, deadline, { value: ethers.parseEther("1") })).to.be.reverted;
    await A.connect(trader).swapExactNativeForTokens(quote, deadline, { value: ethers.parseEther("1") });
    expect(await T.balanceOf(trader.address)).to.equal(quote);
  });
});
