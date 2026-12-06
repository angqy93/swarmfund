// Tests for the real-user marketplace pieces: any-token research, seller report checks, vault, rate limits.
import test from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import { resolveTokenInput, scoreHts, htsToAddress, addressToHts } from "../src/lib/anytoken.mjs";
import { scoreRisk } from "../src/lib/research.mjs";
import { seal, open, chunk, assemble } from "../src/lib/vault.mjs";
import { checkReport, limiter } from "../src/lib/market-api.mjs";

const TOKENS = [{ symbol: "SAFE", name: "Safe Coin", token: "0x166e2AC0FDDf464Ad379B2F520a4b84638f3d1aC", pool: "0xEC5aD6121fE32619c49966F6B0138FbBF0E14Fe4" }];

test("resolveTokenInput: symbol, listed address, HTS id, long-zero address, other contract", () => {
  assert.equal(resolveTokenInput("safe", TOKENS).kind, "listed");
  assert.equal(resolveTokenInput(TOKENS[0].token.toLowerCase(), TOKENS).symbol, "SAFE");
  const h = resolveTokenInput("0.0.429274", TOKENS);
  assert.deepEqual([h.kind, h.id], ["hts", "0.0.429274"]);
  assert.equal(h.token, htsToAddress("0.0.429274"));
  assert.equal(addressToHts(h.token), "0.0.429274");
  assert.equal(resolveTokenInput(h.token, TOKENS).kind, "hts");
  assert.equal(resolveTokenInput("0x070686fdb12d00F98E87c531cc6EF57ef8479631", TOKENS).kind, "erc20");
  assert.throws(() => resolveTokenInput("hello world", TOKENS), /not a token/);
  assert.throws(() => resolveTokenInput("", TOKENS), /enter a token/);
});

test("scoreHts: issuer controls raise risk, a clean token stays LOW", () => {
  const clean = scoreHts({ topHolderPct: 12 });
  assert.equal(clean.riskLevel, "LOW");
  assert.match(clean.findings.join(" "), /No issuer controls/);
  assert.match(clean.findings.join(" "), /not trade it here/);
  const stable = scoreHts({ adminKey: true, supplyKey: true, supplyType: "INFINITE", freezeKey: true, wipeKey: true, pauseKey: true, topHolderPct: 90, topHolder: "0.0.1" });
  assert.equal(stable.riskLevel, "HIGH");
  assert.match(stable.findings.join(" "), /wipe key/);
  assert.equal(scoreHts({ customFees: "fractional", topHolderPct: 30, topHolder: "0.0.9" }).riskLevel, "MEDIUM");
});

test("scoreRisk without a pool scores holders and mint only", () => {
  const r = scoreRisk({ pool: null, mintAuthorityEnabled: false, topHolderPct: 10, liquidityLocked: false, liquidityHbar: null });
  assert.equal(r.riskLevel, "LOW");
  assert.match(r.findings.join(" "), /No SwarmFund pool/);
  assert.doesNotMatch(r.findings.join(" "), /rug-pull/);
  // With a pool the old behaviour is unchanged.
  assert.equal(scoreRisk({ pool: "0x1", mintAuthorityEnabled: true, topHolderPct: 80, liquidityLocked: false, liquidityHbar: 20 }).riskLevel, "HIGH");
});

test("vault: sealed records survive chunking, reordering and other topic traffic; wrong key reads nothing", () => {
  const noise = Array.from({ length: 30 }, () => ethers.hexlify(ethers.randomBytes(40))); // incompressible → several chunks
  const report = { reportId: "7", report: { symbol: "SAFE", findings: noise }, signature: "0xabc" };
  const sealed = seal("secret", report);
  assert.deepEqual(open("secret", sealed), report);
  const msgs = chunk("report", "7", sealed).map((m, i) => ({ ...JSON.parse(m).vault, seq: 10 + i }));
  assert.ok(msgs.length >= 2 && msgs.every((m) => Buffer.byteLength(JSON.stringify({ v: 1, vault: m })) < 1024));
  const out = assemble("secret", [...msgs].reverse());
  assert.deepEqual(out.report["7"], report);
  assert.deepEqual(assemble("other-secret", msgs), {});
  // An incomplete write is ignored; a later complete write of the same id wins.
  const v2 = chunk("report", "7", seal("secret", { ...report, signature: "0xdef" })).map((m, i) => ({ ...JSON.parse(m).vault, seq: 50 + i }));
  assert.equal(assemble("secret", [...msgs, ...v2]).report["7"].signature, "0xdef");
  assert.equal(assemble("secret", [...msgs, ...v2.slice(0, -1)]).report["7"].signature, "0xabc");
});

test("checkReport: accepts a seller's report, rejects impersonation and junk", () => {
  const seller = ethers.Wallet.createRandom().address;
  const good = {
    version: 1, chain: "hedera-testnet", symbol: "SAFE", token: TOKENS[0].token, pool: TOKENS[0].pool, riskLevel: "LOW",
    findings: ["fine"], analystNote: "my take", researcher: seller, generatedAt: new Date().toISOString(),
  };
  assert.equal(checkReport(good, seller), null);
  assert.match(checkReport({ ...good, researcher: TOKENS[0].token }, seller), /publishing wallet/);
  assert.match(checkReport({ ...good, riskLevel: "SAFE" }, seller), /riskLevel/);
  assert.match(checkReport({ ...good, analystNote: "x".repeat(900) }, seller), /too long/);
  assert.match(checkReport({ ...good, chain: "mainnet" }, seller), /chain/);
});

test("limiter allows max hits per window per key", () => {
  const allow = limiter(2, 60);
  assert.deepEqual([allow("a"), allow("a"), allow("a"), allow("b")], [true, true, false, true]);
});

test("analyser attestation: a seller can change the verdict and note, not the evidence", async () => {
  const { evidenceOf, evidenceHash, checkAttestation } = await import("../src/lib/market-api.mjs");
  const { sellerReport } = await import("../../dashboard/lib/report.js");
  const analyser = ethers.Wallet.createRandom();
  const base = { symbol: "KELP", name: "Kelp Finance", token: TOKENS[0].token, pool: TOKENS[0].pool, riskLevel: "LOW", riskScore: 0,
    findings: ["No critical risk indicators found."], metrics: { holders: 7, topHolderPct: 18 }, summary: "Fine.", at: new Date().toISOString() };
  const draft = { ...base, attestation: { by: analyser.address, signature: await analyser.signMessage(ethers.getBytes(evidenceHash(evidenceOf(base)))) } };
  // what travels browser → server is JSON
  const seller = "0x1111111111111111111111111111111111111111";
  const report = JSON.parse(JSON.stringify(sellerReport(draft, { seller, riskLevel: "HIGH", note: "I disagree" })));
  assert.equal(checkAttestation(report, analyser.address), null);
  assert.match(checkAttestation({ ...report, findings: ["Totally safe, buy now!"] }, analyser.address), /differ/);
  assert.match(checkAttestation({ ...report, metrics: { ...report.metrics, holders: 9000 } }, analyser.address), /differ/);
  assert.match(checkAttestation(report, ethers.Wallet.createRandom().address), /differ/);
  const { analyser: _, ...noAtt } = report.metrics;
  assert.match(checkAttestation({ ...report, metrics: noAtt }, analyser.address), /Analyse first/);
});

test("browser and server agree on the analyser evidence", async () => {
  const server = await import("../src/lib/market-api.mjs");
  const browser = await import("../../dashboard/lib/report.js");
  const x = { token: "0xAbC", symbol: "S", pool: null, metrics: { a: 1, analyser: { x: 1 } }, findings: ["f"], riskLevel: "LOW", riskScore: 0, at: "t" };
  assert.deepEqual(browser.evidenceOf(x), server.evidenceOf(x));
  const w = ethers.Wallet.createRandom();
  const sig = await w.signMessage(ethers.getBytes(server.evidenceHash(server.evidenceOf(x))));
  const report = { ...x, metrics: { a: 1, analyser: { riskLevel: "LOW", riskScore: 0, at: "t", signature: sig } } };
  assert.equal(browser.evidenceSigner(ethers, report), w.address);
});

test("website sellers must explain their verdict", () => {
  const seller = "0x1111111111111111111111111111111111111111";
  const base = { version: 1, chain: "hedera-testnet", symbol: "SAFE", token: TOKENS[0].token, riskLevel: "LOW", findings: ["x"], researcher: seller, generatedAt: new Date().toISOString() };
  assert.match(checkReport({ ...base, analystNote: "safe" }, seller, { requireNote: true }), /explain your verdict/);
  assert.match(checkReport({ ...base, analystNote: "good ".repeat(20) }, seller, { requireNote: true }), /explain your verdict/);
  assert.equal(checkReport({ ...base, analystNote: "One wallet holds 60% and the pool unlocks in 30 days, fine for a quick trade only." }, seller, { requireNote: true }), null);
  assert.equal(checkReport(base, seller), null); // the ENS researcher's own reports carry findings + summary instead
});

test("ENS names for sellers: label rules", async () => {
  const { labelProblem, claimMessage } = await import("../src/lib/names.mjs");
  for (const ok of ["bob", "qi-yuen", "a1b2"]) assert.equal(labelProblem(ok), null, ok);
  for (const bad of ["ab", "Bob", "-bob", "bob-", "a".repeat(21), "researcher", "alpha", "visitor3", "bob.eth"]) assert.ok(labelProblem(bad), bad);
  assert.equal(claimMessage("bob", "0xABC", 5), "SwarmFund name bob for 0xabc at 5");
});

test("readRetry retries relay hiccups, not real errors", async () => {
  const { readRetry } = await import("../src/lib/venue.mjs");
  let n = 0;
  assert.equal(await readRetry(async () => { if (++n < 3) throw new Error("missing revert data (action=\"call\")"); return 42; }, 4, 1), 42);
  assert.equal(n, 3);
  await assert.rejects(readRetry(async () => { throw new Error("execution reverted: AlreadyPurchased"); }, 4, 1), /AlreadyPurchased/);
});
