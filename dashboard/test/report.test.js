import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { canonical, reportHash, sellerReport, marketRows, myActivity, deliveryMessage } from "../lib/report.js";
import { canonical as agentCanonical, reportHash as agentHash } from "../../agents/src/lib/research.mjs";

const require = createRequire(import.meta.url);
const ethers = require("../../node_modules/ethers");
const HBAR = 100_000_000n;

const draft = {
  symbol: "SAFE", name: "Safe Coin", token: "0x166e2AC0FDDf464Ad379B2F520a4b84638f3d1aC", pool: "0xEC5aD6121fE32619c49966F6B0138FbBF0E14Fe4",
  riskLevel: "LOW", riskScore: 0, findings: ["No critical risk indicators found."], summary: "Looks fine.",
  metrics: { symbol: "SAFE", topHolderPct: 10, holders: 9, liquidityHbar: 20.5, mintAuthorityEnabled: false, nested: { a: [1, "x"] } },
};

test("browser and agent hash a report identically", () => {
  const r = sellerReport(draft, { seller: "0x1111111111111111111111111111111111111111", riskLevel: "MEDIUM", note: "  watch the team wallet ", now: new Date(0) });
  assert.equal(canonical(r), agentCanonical(r));
  assert.equal(reportHash(ethers, r), agentHash(r));
  // what goes over the wire (JSON) hashes the same after parsing
  assert.equal(reportHash(ethers, JSON.parse(JSON.stringify(r))), agentHash(r));
});

test("sellerReport keeps the analyser verdict next to the seller's", () => {
  const r = sellerReport(draft, { seller: "0xS", riskLevel: "HIGH", note: "" });
  assert.equal(r.riskLevel, "HIGH");
  assert.deepEqual(r.metrics.analyser, { riskLevel: "LOW", riskScore: 0, at: null, by: null, signature: null });
  assert.equal(r.analystNote, undefined);
  assert.equal(sellerReport(draft, { seller: "0xS", riskLevel: "LOW", note: "x".repeat(900) }).analystNote.length, 800);
  assert.equal(deliveryMessage("7", "0xABC", 5), "SwarmFund report 7 for 0xabc at 5");
});

const rep = (id, extra) => ({
  reportId: String(id), researcher: "0xR", symbol: "SAFE", token: draft.token, p0: 10n * HBAR, pMin: 4n * HBAR, step: 2n * HBAR,
  currentPrice: 10n * HBAR, nextPurchase: 1, expired: false, buyers: [], researcherRevenue: 0n, ...extra,
});

test("marketRows: one row per token, cheapest live report first, unlabelled reports ignored", () => {
  const tokens = [{ symbol: "SAFE", name: "Safe Coin", token: draft.token, pool: draft.pool }, { symbol: "EXM", name: "Example Moon", token: "0x0706", pool: "0x97d5" }];
  const reports = [
    rep(1, { currentPrice: 8n * HBAR, buyers: [{ buyer: "0xA", paid: 10n * HBAR, rebates: 0n }] }),
    rep(2, { researcher: "0xME", currentPrice: 6n * HBAR }),
    rep(3, { expired: true, currentPrice: 4n * HBAR }),
    rep(4, { symbol: null }),
    rep(5, { symbol: "USDC", token: "0x00000000000000000000000000000000000682da", name: "USD Coin" }),
  ];
  const rows = marketRows(tokens, reports, { me: "0xme" });
  const safe = rows.find((r) => r.symbol === "SAFE");
  assert.equal(safe.best.reportId, "2");
  assert.equal(safe.liveCount, 2);
  assert.equal(safe.sellers, 2);
  assert.equal(safe.buyers, 1);
  assert.deepEqual(safe.mine.map((r) => r.reportId), ["2"]);
  assert.equal(rows[0].symbol, "SAFE"); // live research + buyers sorts first
  const usdc = rows.find((r) => r.symbol === "USDC");
  assert.equal(usdc.tradable, false);
  assert.equal(rows.find((r) => r.symbol === "EXM").best, null);
  // legacy listings carry only a symbol: they join the token by symbol
  const legacy = marketRows(tokens, [rep(9, { token: null })]);
  assert.equal(legacy.find((r) => r.symbol === "SAFE").reports.length, 1);
});

test("myActivity sums what I paid, got back and earned", () => {
  const reports = [
    rep(1, { buyers: [{ buyer: "0xMe", paid: 10n * HBAR, rebates: 3n * HBAR }] }),
    rep(2, { researcher: "0xme", researcherRevenue: 9n * HBAR }),
  ];
  const a = myActivity(reports, "0xME");
  assert.equal(a.paid, 10n * HBAR);
  assert.equal(a.rebates, 3n * HBAR);
  assert.equal(a.sales, 9n * HBAR);
  assert.equal(a.bought.length, 1);
  assert.equal(a.sold.length, 1);
});

test("marketRows never offers a report its host can no longer deliver", () => {
  const tokens = [{ symbol: "SAFE", name: "Safe Coin", token: draft.token, pool: draft.pool }];
  const reports = [rep(2, { currentPrice: 6n * HBAR }), rep(10, { currentPrice: 10n * HBAR })];
  assert.equal(marketRows(tokens, reports)[0].best.reportId, "2"); // host unknown: cheapest
  const row = marketRows(tokens, reports, { hosted: new Set(["10"]) })[0];
  assert.equal(row.best.reportId, "10");
  assert.equal(row.liveCount, 1);
  assert.equal(marketRows(tokens, reports, { hosted: new Set() })[0].best, null);
});

test("activity feed + rebate alerts", async () => {
  const { activityFeed, rebatesByReport, newRebates } = await import("../lib/report.js");
  const reports = [
    rep(1, { publishedAt: 1000, buyers: [{ buyer: "0xA", paid: 10n * HBAR, rebates: 2n * HBAR, number: 1, at: 2000 }, { buyer: "0xB", paid: 8n * HBAR, rebates: 0n, number: 2, at: 3000 }] }),
    rep(2, { symbol: null, publishedAt: 5000 }),
  ];
  const feed = activityFeed(reports);
  assert.deepEqual(feed.map((i) => `${i.kind}:${i.at}`), ["buy:3000", "buy:2000", "publish:1000"]);
  const now = rebatesByReport(reports, "0xa");
  assert.deepEqual(now, { 1: 2n * HBAR });
  assert.deepEqual(newRebates({ 1: String(1n * HBAR) }, now, reports), [{ reportId: "1", symbol: "SAFE", gained: 1n * HBAR }]);
  assert.deepEqual(newRebates(now, now, reports), []);
});
