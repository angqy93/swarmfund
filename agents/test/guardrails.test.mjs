// Unit tests for the deterministic parts of the agents. Run: npm test -w agents
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, DEFAULT_POLICY } from "../src/lib/guardrails.mjs";
import { scoreRisk, canonical, reportHash } from "../src/lib/research.mjs";

const goodCase = () => ({
  chainId: 296n,
  proposal: { action: "SWAP" },
  report: { riskLevel: "LOW", generatedAt: new Date().toISOString() },
  verification: { signatureValid: true, hashMatches: true },
  market: { liquidityHbar: 20, priceImpactBps: 50 },
  policy: { ...DEFAULT_POLICY },
  spentHbar: 6,
  alreadyDecided: false,
});

test("allows a clean, verified, in-budget trade", () => {
  assert.equal(evaluate(goodCase()).allowed, true);
});

const vetoes = {
  "mainnet chain": (c) => (c.chainId = 295n),
  "bad signature": (c) => (c.verification.signatureValid = false),
  "tampered report": (c) => (c.verification.hashMatches = false),
  "stale report": (c) => (c.report.generatedAt = new Date(Date.now() - 2 * 3600_000).toISOString()),
  "high risk": (c) => (c.report.riskLevel = "HIGH"),
  "over budget": (c) => (c.spentHbar = c.policy.budgetHbar),
  "thin liquidity": (c) => (c.market.liquidityHbar = 1),
  "price impact": (c) => (c.market.priceImpactBps = 900),
  "duplicate": (c) => (c.alreadyDecided = true),
  "model refuses": (c) => (c.proposal.action = "REFUSE"),
};
for (const [name, mutate] of Object.entries(vetoes)) {
  test(`vetoes trade: ${name}`, () => {
    const c = goodCase();
    mutate(c);
    assert.equal(evaluate(c).allowed, false);
  });
}

test("risk scoring: rug-like token is HIGH, clean token is LOW", () => {
  const risky = scoreRisk({ mintAuthorityEnabled: true, topHolderPct: 90, liquidityLocked: false, liquidityHbar: 20 });
  const clean = scoreRisk({ mintAuthorityEnabled: false, topHolderPct: 12, liquidityLocked: true, liquidityHbar: 20 });
  assert.equal(risky.riskLevel, "HIGH");
  assert.equal(clean.riskLevel, "LOW");
});

test("report hash is independent of key order", () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 3, c: 4 }] }), canonical({ a: [2, { c: 4, d: 3 }], b: 1 }));
  assert.equal(reportHash({ x: 1, y: 2 }), reportHash({ y: 2, x: 1 }));
});
