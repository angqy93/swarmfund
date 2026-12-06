import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReports, economics, decodeHcsMessage, hbar, esc } from "../lib/model.js";

const HBAR = 100_000_000n;

// Test fixture: replays SwarmFundMarketplace.buy() and emits the same events the contract would.
function simulateSales(reportId, buyers, { p0 = 10n * HBAR, pMin = 4n * HBAR, step = 2n * HBAR } = {}) {
  const events = [{ name: "ReportPublished", reportId, researcher: "0xR", initialPrice: p0, minPrice: pMin, priceStep: step, expiresAt: 0n, tx: "0xpub" }];
  const paid = [], earned = [];
  buyers.forEach((buyer, i) => {
    const n = i + 1;
    const d = step * BigInt(n - 1);
    const price = d >= p0 ? pMin : (p0 - d < pMin ? pMin : p0 - d);
    let researcherShare = n === 1 ? (price * 9000n) / 10000n : (price * 5000n) / 10000n;
    const rebatePool = n === 1 ? 0n : (price * 4000n) / 10000n;
    const protocolShare = price - researcherShare - rebatePool;
    if (rebatePool > 0n) {
      const share = rebatePool / BigInt(i);
      let overflow = rebatePool - share * BigInt(i);
      for (let j = 0; j < i; j++) {
        const room = paid[j] > earned[j] ? paid[j] - earned[j] : 0n;
        const give = share < room ? share : room;
        if (give > 0n) { earned[j] += give; events.push({ name: "RebateCredited", reportId, buyer: buyers[j], amount: give }); }
        overflow += share - give;
      }
      if (overflow > 0n) { researcherShare += overflow; events.push({ name: "RebateOverflow", reportId, amountToResearcher: overflow }); }
    }
    paid.push(price); earned.push(0n);
    events.push({ name: "ReportPurchased", reportId, buyer, purchaseNumber: n, price, researcherShare, rebatePool, protocolShare, tx: `0xbuy${n}` });
  });
  return events;
}

const hcsMsg = (sequence, body) => ({
  sequence_number: sequence,
  consensus_timestamp: "1796522682.000000001",
  message: Buffer.from(JSON.stringify({ v: 1, body, signature: "0xsig" })).toString("base64"),
});

test("10 buyers reproduce the README economics", () => {
  const buyers = Array.from({ length: 10 }, (_, i) => `0xB${i}`);
  const reports = buildReports(simulateSales("1", buyers), [], 0);
  const e = economics(reports);
  assert.equal(hbar(e.totalPaid), "52");
  assert.equal(hbar(e.researcherRevenue), "30");
  assert.equal(hbar(e.rebates), "16.8");
  assert.equal(hbar(e.protocol), "5.2");
  assert.equal(e.purchases, 10);
  assert.equal(e.firstBuyer.reportId, "1");
  assert.equal(hbar(e.firstBuyer.net), "3.4737");
  assert.equal(e.firstBuyer.savedPct, 65);
});

test("report rows: buyers in order, live price, next purchase, risk joined from HCS", () => {
  const events = simulateSales("2", ["0xA", "0xG"]);
  const hcs = [decodeHcsMessage(hcsMsg(1, { type: "REPORT_PUBLISHED", reportId: "2", symbol: "SAFE", risk: "LOW", score: 0, agent: "0xr" }))];
  const [r] = buildReports(events, hcs, 0);
  assert.equal(r.symbol, "SAFE");
  assert.equal(r.risk, "LOW");
  assert.equal(r.nextPurchase, 3);
  assert.equal(hbar(r.currentPrice), "6");
  assert.equal(r.expired, false);
  assert.deepEqual([r.p0, r.pMin, r.step].map(hbar), ["10", "4", "2"]); // chart's price schedule
  assert.deepEqual(r.buyers.map((b) => [b.buyer, b.number, hbar(b.paid), hbar(b.rebates), hbar(b.net)]),
    [["0xA", 1, "10", "3.2", "6.8"], ["0xG", 2, "8", "0", "8"]]);
});

test("unknown risk, expiry, and economics with no data", () => {
  const events = [{ name: "ReportPublished", reportId: "7", researcher: "0xR", initialPrice: 10n * HBAR, minPrice: 4n * HBAR, priceStep: 2n * HBAR, expiresAt: 100n, tx: "0x1" }];
  const [r] = buildReports(events, [], 101);
  assert.equal(r.symbol, null);
  assert.equal(r.risk, null);
  assert.equal(r.expired, true);
  assert.equal(hbar(r.currentPrice), "10");
  const e = economics([]);
  assert.equal(e.purchases, 0);
  assert.equal(e.firstBuyer, null);
});

test("risk labels only come from the report's own researcher (the HCS topic is open to anyone)", () => {
  const events = simulateSales("3", []);
  const hcs = [
    decodeHcsMessage(hcsMsg(1, { type: "REPORT_PUBLISHED", reportId: "3", symbol: "EXM", risk: "HIGH", agent: "0xR" })),
    decodeHcsMessage(hcsMsg(2, { type: "REPORT_PUBLISHED", reportId: "3", symbol: "EXM", risk: "LOW", agent: "0xAttacker" })),
  ];
  assert.equal(buildReports(events, hcs, 0)[0].risk, "HIGH");
});

test("HCS decoding ignores junk on the open topic", () => {
  assert.equal(decodeHcsMessage({ sequence_number: 1, consensus_timestamp: "1.0", message: Buffer.from("hello").toString("base64") }), null);
  assert.equal(decodeHcsMessage({ sequence_number: 2, consensus_timestamp: "1.0", message: Buffer.from('{"v":1}').toString("base64") }), null);
  const ok = decodeHcsMessage(hcsMsg(3, { type: "DECISION", action: "REFUSE", reason: "risk — high" }));
  assert.equal(ok.sequence, 3);
  assert.equal(ok.body.reason, "risk — high"); // UTF-8 survives base64
  assert.equal(ok.signature, "0xsig");
  assert.ok(ok.at instanceof Date);
});

test("esc neutralises HTML from untrusted messages", () => {
  assert.equal(esc(`<img src=x onerror="a">&'`), "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;");
  assert.equal(esc(null), "");
});
