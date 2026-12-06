// Unit tests for the deterministic parts of the agents. Run: npm test -w agents
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, DEFAULT_POLICY } from "../src/lib/guardrails.mjs";
import { scoreRisk, canonical, reportHash, holderBalances } from "../src/lib/research.mjs";
import { ethers } from "ethers";
import { fetchRetry } from "../src/lib/config.mjs";
import { extractJson, decide } from "../src/lib/ai.mjs";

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

// holderBalances reads the mirror node; stub fetch with fake pages.
const pad = (a) => ethers.zeroPadValue(a, 32);
const A = "0x00000000000000000000000000000000000000aa", B = "0x00000000000000000000000000000000000000bb";
function stubFetch(pageFor) {
  const real = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => ({ ok: true, json: async () => pageFor(n++) });
  return () => (globalThis.fetch = real);
}

test("holder balances count only Transfer events", async () => {
  const restore = stubFetch(() => ({ logs: [
    { topics: [ethers.id("Transfer(address,address,uint256)"), pad(ethers.ZeroAddress), pad(A)], data: ethers.toBeHex(100, 32) },
    { topics: [ethers.id("Approval(address,address,uint256)"), pad(A), pad(B)], data: ethers.toBeHex(999, 32) },
  ], links: { next: null } }));
  try {
    const b = await holderBalances("0xtoken");
    assert.equal(b.get(ethers.getAddress(A)), 100n);
    assert.equal(b.has(ethers.getAddress(B)), false);
  } finally { restore(); }
});

test("holder balances refuse to score a cut-off history (fail closed)", async () => {
  const restore = stubFetch(() => ({ logs: [], links: { next: "/api/v1/next" } }));
  try {
    await assert.rejects(holderBalances("0xtoken"), /partial history/);
  } finally { restore(); }
});

test("fetchRetry retries tunnel errors but never a real refusal", async () => {
  const real = globalThis.fetch;
  const run = async (statuses) => {
    let calls = 0;
    globalThis.fetch = async () => ({ status: statuses[Math.min(calls++, statuses.length - 1)] });
    const r = await fetchRetry("http://x", {}, { waitMs: 0 });
    return { status: r.status, calls };
  };
  try {
    assert.deepEqual(await run([408, 502, 200]), { status: 200, calls: 3 });
    assert.deepEqual(await run([402]), { status: 402, calls: 1 });
    assert.deepEqual(await run([502]), { status: 502, calls: 4 }); // gives up after 4 tries
  } finally { globalThis.fetch = real; }
});

test("reads the model's answer even with extra text, fences or bad fields", () => {
  const ok = extractJson('{"action":"REFUSE","confidence":0.9,"reasoning":"80% in one wallet"} Note: see {risk}');
  assert.deepEqual(ok, { action: "REFUSE", confidence: 0.9, reasoning: "80% in one wallet" });
  assert.equal(extractJson('```json\n{"action":"SWAP","confidence":0.7,"reasoning":"ok"}\n```').action, "SWAP");
  assert.deepEqual(extractJson('{"action":"SWAP","confidence":"high"}'), { action: "SWAP", confidence: 0, reasoning: "(no reason given)" });
  assert.equal(extractJson('{"action":"SWAP","confidence":7,"reasoning":"x"}').confidence, 1);
  assert.throws(() => extractJson('{"action":"BUY"}'), /invalid action/);
  assert.throws(() => extractJson("no json here"), /did not return JSON/);
});

test("decide: AI gets readable numbers, and falls back to labelled rules when the AI is down", async () => {
  const real = globalThis.fetch, hadKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-key";
  const args = {
    report: { symbol: "SAFE", riskLevel: "LOW", riskScore: 0, findings: [], metrics: {}, generatedAt: new Date().toISOString() },
    market: { liquidityHbar: 20, tradeSizeHbar: 0.5, priceImpactBps: 272, amountInTinybar: "50000000", expectedOut: "123" },
    policy: { ...DEFAULT_POLICY }, verification: { hashMatches: true, signatureValid: true },
  };
  try {
    let sent;
    globalThis.fetch = async (_url, opts) => { sent = JSON.parse(opts.body).messages[0].content;
      return { ok: true, json: async () => ({ content: [{ text: '{"action":"SWAP","confidence":0.8,"reasoning":"impact 2.72%, pool 20 HBAR"}' }] }) }; };
    const p = await decide(args);
    assert.equal(p.action, "SWAP");
    assert.match(sent, /"priceImpactPct": 2.72/);
    assert.doesNotMatch(sent, /amountInTinybar|expectedOut/);
    assert.match(sent, /"signatureValid": true/);

    globalThis.fetch = async () => { throw new Error("overloaded"); };
    const f = await decide(args);
    assert.equal(f.action, "SWAP");
    assert.equal(f.model, "rules-only (AI unavailable)");
    assert.match(f.reasoning, /AI unavailable \(overloaded\)/);
  } finally {
    globalThis.fetch = real;
    if (hadKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = hadKey;
  }
});
