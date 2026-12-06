// Trading agent: discovers a researcher through ENS, buys its report on the SwarmFund
// marketplace (Hedera), verifies it, asks an LLM for a decision, applies deterministic
// guardrails, logs the decision to HCS, and executes or refuses a real testnet swap.
//
//   node agents/trader.mjs --agent alpha --token SAFE
//   node agents/trader.mjs --agent beta  --token EXM
import fs from "node:fs";
import path from "node:path";
import { ethers } from "ethers";
import {
  AGENTS_DIR, env, hederaWallet, loadDeployment, loadAbi, tinybarToWeibar, tinybarToHbar, hashscanTx, log, HEDERA_CHAIN_ID, fetchRetry,
} from "./lib/config.mjs";
import { discoverResearcher } from "./lib/ens.mjs";
import { reportHash } from "./lib/research.mjs";
import { decide, decideResearch, assertAiConfigured } from "./lib/ai.mjs";
import { evaluate, evaluateResearch, DEFAULT_POLICY } from "./lib/guardrails.mjs";
import { marketSnapshot, executeSwap, readRetry } from "./lib/venue.mjs";
import { submitAudit } from "./lib/hcs.mjs";

// Outcome messages are written AFTER the action already happened, so a logging failure must
// not turn a successful swap into a crash. (DECISION / RESEARCH messages stay mandatory.)
async function auditOutcome(dep, wallet, payload) {
  try { await submitAudit(dep.hcsTopic, wallet, { type: "OUTCOME", ...payload }); }
  catch (e) { log(payload.ens || "trader", `⚠ OUTCOME not recorded on HCS: ${e.message}`); }
}

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const AGENT = arg("agent", "alpha");
const SYMBOL = arg("token");
if (!SYMBOL) { console.error("usage: node agents/trader.mjs --agent alpha --token SAFE"); process.exit(1); }

// Per-agent policy: env overrides on top of defaults, e.g. TRADER_BETA_MAX_RISK=MEDIUM
const U = AGENT.toUpperCase();
const policy = {
  ...DEFAULT_POLICY,
  maxRisk: env(`TRADER_${U}_MAX_RISK`, DEFAULT_POLICY.maxRisk),
  tradeSizeHbar: Number(env(`TRADER_${U}_TRADE_HBAR`, DEFAULT_POLICY.tradeSizeHbar)),
  budgetHbar: Number(env(`TRADER_${U}_BUDGET_HBAR`, DEFAULT_POLICY.budgetHbar)),
  plannedExposureHbar: Number(env(`TRADER_${U}_EXPOSURE_HBAR`, DEFAULT_POLICY.plannedExposureHbar)),
};

const JOURNAL = path.join(AGENTS_DIR, "data", `journal-${AGENT}.json`);
fs.mkdirSync(path.dirname(JOURNAL), { recursive: true });
const journal = fs.existsSync(JOURNAL) ? JSON.parse(fs.readFileSync(JOURNAL, "utf8")) : { spentHbar: 0, decisions: {} };
const saveJournal = () => fs.writeFileSync(JOURNAL, JSON.stringify(journal, null, 2));

const wallet = hederaWallet(`TRADER_${U}_KEY`);
const dep = loadDeployment();
const myEns = process.env[`TRADER_${U}_ENS`] || null;

async function main() {
  assertAiConfigured(); // before any purchase
  const net = await readRetry(() => wallet.provider.getNetwork());
  if (net.chainId !== HEDERA_CHAIN_ID) throw new Error(`refusing to run on chain ${net.chainId}: testnet only`);
  log(AGENT, `wallet ${wallet.address} · policy ${JSON.stringify(policy)}`);

  // 1. Discover the researcher through live ENS resolution (Sepolia).
  const researcherName = env("RESEARCHER_ENS");
  const researcher = await discoverResearcher(researcherName);
  log(AGENT, `ENS ${researcherName} → endpoint ${researcher.url}, marketplace ${researcher.marketplace}, signer ${researcher.hederaEvm}`);
  const market = new ethers.Contract(researcher.marketplace, loadAbi("SwarmFundMarketplace"), wallet);

  // 2. Pick a report for the token from the marketplace catalogue. Any seller may list one (the ENS
  //    researcher or a website user); prefer the cheapest live report, newest on a tie. Fresh reports only.
  const target = dep.tokens.find((t) => t.symbol === SYMBOL);
  if (!target) throw new Error(`${SYMBOL} has no SwarmFund pool to trade (listed: ${dep.tokens.map((t) => t.symbol).join(", ")})`);
  const pickListing = async () => {
    const cat = await fetchRetry(`${researcher.url}/reports`);
    if (!cat.ok) throw new Error(`researcher catalogue failed: ${cat.status} ${await cat.text()}`);
    return (await cat.json())
      .filter((r) => String(r.token).toLowerCase() === target.token.toLowerCase() && !r.expired)
      .filter((r) => Date.now() - Date.parse(r.generatedAt) < policy.maxReportAgeSec * 1000)
      // Anyone can list a report, so by default an agent only pays sellers with an ENS identity (no spam accounts).
      .filter((r) => r.verifiedSeller || process.env[`TRADER_${U}_ANY_SELLER`] === "1")
      .sort((a, b) => a.priceHbar - b.priceHbar || Number(b.reportId) - Number(a.reportId))[0];
  };
  let listing = await pickListing();
  if (!listing) {
    // Nothing fresh to buy: commission new research from the researcher (it publishes, then we can buy).
    log(AGENT, `no fresh report for ${SYMBOL} — asking ${researcherName} to research it now`);
    const rq = await fetchRetry(`${researcher.url}/research/request`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: target.token }),
    }, { tries: 2, waitMs: 3000 });
    if (!rq.ok) throw new Error(`research request failed: ${rq.status} ${await rq.text()}`);
    log(AGENT, `${researcherName} published report #${(await rq.json()).reportId} for ${SYMBOL}`);
    listing = await pickListing();
  }
  if (!listing) throw new Error(`no fresh report for ${SYMBOL} at ${researcher.url}`);
  const id = listing.reportId;
  const decisionKey = `${id}:${SYMBOL}`;
  const sellerName = listing.sellerEns ?? `seller ${listing.seller}`;
  log(AGENT, `report #${id} for ${SYMBOL} by ${sellerName}: purchase #${listing.nextPurchaseNumber} at ${listing.priceHbar} HBAR`);

  // 3. Smart buyer: is the report worth its price for my plan? AI proposes, research guardrails decide,
  //    HCS records it BEFORE any payment. SKIP = pay nothing and wait for the price to fall.
  if (!(await readRetry(() => market.hasPurchased(id, wallet.address)))) {
    const [price] = await readRetry(() => market.quote(id));
    const priceHbar = tinybarToHbar(price);
    const rp = await decideResearch({ symbol: SYMBOL, priceHbar, buyerNumber: listing.nextPurchaseNumber, policy, spentHbar: journal.spentHbar });
    const rv = evaluateResearch({ proposal: rp, priceHbar, policy, spentHbar: journal.spentHbar });
    const rFailed = rv.checks.filter((c) => !c.pass).map((c) => c.name);
    log(AGENT, `${rp.model} proposed ${rp.action} on the report: ${rp.reasoning}`);
    rv.checks.forEach((c) => log(AGENT, `  ${c.pass ? "✓" : "✗"} ${c.name}: ${c.detail}`));
    const ra = await submitAudit(dep.hcsTopic, wallet, {
      type: "RESEARCH", ens: myEns, reportId: id, symbol: SYMBOL, price: priceHbar, proposed: rp.action,
      action: rv.allowed ? "BUY" : "SKIP", model: rp.model, reason: String(rp.reasoning).slice(0, 220), failed: rFailed,
    });
    log(AGENT, `research decision recorded on HCS #${ra.sequence}`);
    if (!rv.allowed) { log(AGENT, `SKIPPED report #${id} at ${priceHbar} HBAR (${rFailed.join(", ")}) — waiting for the price to fall`); return; }
    const tx = await market.buy(id, { value: tinybarToWeibar(price), gasLimit: 800_000 });
    await tx.wait();
    journal.spentHbar += priceHbar; saveJournal();
    log(AGENT, `bought report #${id} for ${priceHbar} HBAR — ${hashscanTx(tx.hash)}`);
  } else log(AGENT, `already owns report #${id}`);

  // 4. Fetch the report with a signed request, then verify it end-to-end.
  const ts = Math.floor(Date.now() / 1000);
  const sig = await wallet.signMessage(`SwarmFund report ${id} for ${wallet.address.toLowerCase()} at ${ts}`);
  const r = await fetchRetry(`${researcher.url}/reports/${id}`, { headers: { "x-buyer": wallet.address, "x-timestamp": String(ts), "x-signature": sig } });
  if (!r.ok) throw new Error(`report delivery failed: ${r.status} ${await r.text()}`);
  const delivered = await r.json();
  const onChain = await readRetry(() => market.getReport(id));
  const computed = reportHash(delivered.report);
  // The signature must come from the wallet that published the report on-chain (its seller).
  const verification = {
    // …and it must be about the token we are about to trade.
    hashMatches: computed === onChain.contentHash && String(delivered.report.token).toLowerCase() === target.token.toLowerCase(),
    signatureValid: ethers.verifyMessage(ethers.getBytes(computed), delivered.signature).toLowerCase() === onChain.researcher.toLowerCase(),
    sellerIsEnsResearcher: onChain.researcher.toLowerCase() === researcher.hederaEvm.toLowerCase(),
  };
  log(AGENT, `report verified: hash ${verification.hashMatches ? "✓" : "✗"} signature ${verification.signatureValid ? "✓" : "✗"} → ${delivered.report.riskLevel} risk`);

  // 5. Fresh market data for the proposed trade.
  // Trade only on the SwarmFund pool we know for this token, never on an address taken from the report.
  const snap = await marketSnapshot({ provider: wallet.provider, pool: target.pool, tradeSizeHbar: policy.tradeSizeHbar });

  // 6. LLM proposes, guardrails decide.
  const proposal = await decide({ report: delivered.report, market: snap, policy, verification });
  const verdict = evaluate({
    chainId: net.chainId, proposal, report: delivered.report, verification, market: snap, policy,
    spentHbar: journal.spentHbar, alreadyDecided: Boolean(journal.decisions[decisionKey]?.executed),
  });
  const action = verdict.allowed ? "SWAP" : "REFUSE";
  const failed = verdict.checks.filter((c) => !c.pass).map((c) => c.name);
  log(AGENT, `${proposal.model} proposed ${proposal.action} (${proposal.confidence}): ${proposal.reasoning}`);
  verdict.checks.forEach((c) => log(AGENT, `  ${c.pass ? "✓" : "✗"} ${c.name}: ${c.detail}`));

  // 7. Audit the decision on HCS BEFORE acting. No audit → no trade.
  let audit;
  try {
    audit = await submitAudit(dep.hcsTopic, wallet, {
      type: "DECISION", ens: myEns, reportId: id, symbol: SYMBOL, risk: delivered.report.riskLevel,
      proposed: proposal.action, action, model: proposal.model, conf: proposal.confidence,
      reason: String(proposal.reasoning).slice(0, 220), failed, size: policy.tradeSizeHbar,
    });
    log(AGENT, `decision recorded on HCS topic ${dep.hcsTopic} #${audit.sequence}`);
  } catch (e) {
    log(AGENT, `HCS audit failed (${e.message}) — trade blocked`);
    process.exit(1);
  }

  journal.decisions[decisionKey] = { action, at: new Date().toISOString(), hcs: audit.sequence, failed };
  saveJournal();

  // 8. Execute or refuse.
  if (action === "SWAP") {
    let res;
    try {
      res = await executeSwap({ wallet, pool: target.pool, market: snap, maxSlippageBps: policy.maxSlippageBps });
    } catch (e) {
      // Close the audit trail: a SWAP decision must never be left without an outcome.
      journal.decisions[decisionKey] = { ...journal.decisions[decisionKey], executed: false, error: e.shortMessage || e.message };
      saveJournal();
      await auditOutcome(dep, wallet, { ens: myEns, reportId: id, symbol: SYMBOL, status: "FAILED", error: String(e.shortMessage || e.message).slice(0, 200) });
      throw e;
    }
    journal.spentHbar += policy.tradeSizeHbar;
    journal.decisions[decisionKey] = { ...journal.decisions[decisionKey], executed: true, tx: res.txHash };
    saveJournal();
    log(AGENT, `SWAP executed: ${policy.tradeSizeHbar} HBAR → ${SYMBOL} — ${hashscanTx(res.txHash)}`);
    await auditOutcome(dep, wallet, { ens: myEns, reportId: id, symbol: SYMBOL, status: "EXECUTED", tx: res.txHash });
  } else {
    log(AGENT, `REFUSED trade in ${SYMBOL} (${failed.join(", ")})`);
    await auditOutcome(dep, wallet, { ens: myEns, reportId: id, symbol: SYMBOL, status: "REFUSED", failed });
  }
}

main().then(() => process.exit(0)).catch((e) => { log(AGENT, `error: ${e.message}`); process.exit(1); });
