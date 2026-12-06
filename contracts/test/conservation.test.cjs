// Audit: money is conserved. After any sequence of purchases and withdrawals the contract holds exactly what it
// owes (sum of balances == totalLiabilities == contract balance), every sale is fully split, and no buyer's rebates
// ever exceed what they paid. Odd prices exercise rounding dust.
const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("SwarmFundMarketplace — conservation (audit)", () => {
  it("holds exactly what it owes across many reports, buyers and withdrawals", async () => {
    const [treasury, r1, r2, ...buyers] = await ethers.getSigners();
    const m = await (await ethers.getContractFactory("SwarmFundMarketplace")).deploy(treasury.address);
    const addr = await m.getAddress();
    // two reports with awkward numbers (rounding dust) and different sellers
    await m.connect(r1).publishReport(ethers.ZeroHash, 1_000_003n, 333_331n, 77_777n, 0, "u1");
    await m.connect(r2).publishReport(ethers.id("2"), 10_000_000n, 4_000_000n, 2_000_000n, 0, "u2");
    const people = [treasury, r1, r2, ...buyers.slice(0, 14)];
    let paidIn = 0n, paidOut = 0n;
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };

    for (let step = 0; step < 40; step++) {
      const id = 1n + BigInt(rnd(2));
      const b = buyers[rnd(14)];
      if (!(await m.hasPurchased(id, b.address))) {
        const price = await m.currentPrice(id);
        await (await m.connect(b).buy(id, { value: price })).wait();
        paidIn += price;
      }
      if (rnd(4) === 0) { // someone withdraws
        const w = people[rnd(people.length)];
        const bal = await m.balances(w.address);
        if (bal > 0n) { await m.connect(w).withdraw(); paidOut += bal; }
      }
      // invariant: the contract owes exactly what it holds
      let sum = 0n;
      for (const p of people) sum += await m.balances(p.address);
      expect(sum).to.equal(await m.totalLiabilities());
      expect(await ethers.provider.getBalance(addr)).to.equal(await m.totalLiabilities());
      expect(paidIn - paidOut).to.equal(await m.totalLiabilities());
    }
    // rebates never exceed what a buyer paid
    for (const id of [1n, 2n]) {
      for (const b of await m.buyersOf(id)) {
        expect(await m.rebatesEarned(id, b)).to.be.lte(await m.amountPaid(id, b));
      }
    }
  });

  it("refuses double purchases, the seller buying its own report, wrong payment and empty withdrawals", async () => {
    const [treasury, r, b] = await ethers.getSigners();
    const m = await (await ethers.getContractFactory("SwarmFundMarketplace")).deploy(treasury.address);
    await m.connect(r).publishReport(ethers.ZeroHash, 10n, 4n, 2n, 0, "u");
    await m.connect(b).buy(1, { value: 10n });
    await expect(m.connect(b).buy(1, { value: 8n })).to.be.revertedWithCustomError(m, "AlreadyPurchased");
    await expect(m.connect(r).buy(1, { value: 8n })).to.be.revertedWithCustomError(m, "ResearcherCannotBuy");
    const [c] = (await ethers.getSigners()).slice(3);
    await expect(m.connect(c).buy(1, { value: 7n })).to.be.revertedWithCustomError(m, "WrongPayment");
    await expect(m.connect(c).withdraw()).to.be.revertedWithCustomError(m, "NothingToWithdraw");
  });
});
