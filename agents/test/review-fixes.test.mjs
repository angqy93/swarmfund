// Regression tests for the review fixes (HCS message size, report transport).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitAuditBody } from "../src/lib/hcs.mjs";
import { reportHash } from "../src/lib/research.mjs";

const bytes = (body) => Buffer.byteLength(JSON.stringify({ v: 1, body, signature: "0x" + "0".repeat(130) }));

test("HCS: a normal decision fits unchanged", () => {
  const body = { type: "DECISION", reason: "Top holder 10%, liquidity locked, impact 0.5%", agent: "0x" + "1".repeat(40) };
  assert.deepEqual(fitAuditBody(body), body);
});

test("HCS: an oversized LLM reason (multi-byte characters) is shortened to fit 1024 bytes", () => {
  const body = {
    type: "DECISION", ens: "alpha.swarmfund-team42.eth", reportId: "12", symbol: "SAFE", risk: "LOW",
    proposed: "SWAP", action: "SWAP", model: "claude-sonnet-5-5", conf: 0.92,
    reason: "→ ✓ 流动性已锁定 ".repeat(60), failed: [], size: 0.5,
    agent: "0x" + "1".repeat(40), at: new Date().toISOString(),
  };
  assert.ok(bytes(body) > 1024);
  const fitted = fitAuditBody(body);
  assert.ok(bytes(fitted) <= 1024, `still ${bytes(fitted)} bytes`);
  assert.equal(fitted.action, "SWAP");          // decision fields are never touched
  assert.ok(fitted.reason.endsWith("…"));
});

test("report hash survives the HTTP round trip (JSON serialise → parse)", () => {
  const report = {
    version: 1, symbol: "SAFE", riskLevel: "LOW", riskScore: 0,
    findings: ["No critical risk indicators found (mint renounced, distributed holders, locked liquidity)."],
    metrics: { topHolderPct: 10.01, liquidityHbar: 20.4975, liquidityLocked: true, topHolder: null, holders: 9 },
    summary: "LOW risk — ✓ locked", generatedAt: new Date().toISOString(),
  };
  assert.equal(reportHash(JSON.parse(JSON.stringify(report))), reportHash(report));
});

test("one-click demo: trader log lines map to the outcome a visitor sees", async () => {
  const { classify } = await import("../src/lib/demo.mjs");
  assert.equal(classify("SKIPPED report #3 at 8 HBAR (research-worth-it) — waiting for the price to fall"), "SKIP");
  assert.equal(classify("SWAP executed: 0.5 HBAR → SAFE — https://hashscan.io/testnet/transaction/0xab"), "SWAP");
  assert.equal(classify("REFUSED trade in EXM (risk-acceptable)"), "REFUSE");
  assert.equal(classify("error: report delivery failed: 502"), "ERROR");
  assert.equal(classify("report verified: hash ✓ signature ✓ → LOW risk"), null);
});
