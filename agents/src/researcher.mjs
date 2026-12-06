// Researcher agent + marketplace server.
//  • Analyses tokens on Hedera testnet and publishes signed reports to the SwarmFund marketplace.
//  • Hosts reports from ANY seller (website users publish their own) and serves each one only to
//    wallets that bought it on-chain.
//  • Lets website users research any Hedera token, request a report from this agent, and get test HBAR.
//
//   node agents/researcher.mjs --publish     # analyse + publish fresh reports for the listed tokens, then serve
//   node agents/researcher.mjs               # serve previously published reports
//   node agents/researcher.mjs --publish --republish-min 50 --demo   # judging window (see agents/README.md)
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { ethers } from "ethers";
import {
  AGENTS_DIR, env, hederaWallet, loadDeployment, loadAbi, hbarToTinybar, tinybarToHbar, hashscanTx, log, serial,
} from "./lib/config.mjs";
import { reportHash } from "./lib/research.mjs";
import { researchToken } from "./lib/anytoken.mjs";
import { summarize } from "./lib/ai.mjs";
import { submitAudit } from "./lib/hcs.mjs";
import { createVault } from "./lib/vault.mjs";
import { mountDemo } from "./lib/demo.mjs";
import { mountMarketApi } from "./lib/market-api.mjs";

const AGENT = "researcher";
const STORE = path.join(AGENTS_DIR, "data", "reports.json");
fs.mkdirSync(path.dirname(STORE), { recursive: true });
const store = fs.existsSync(STORE) ? JSON.parse(fs.readFileSync(STORE, "utf8")) : {};
const save = () => fs.writeFileSync(STORE, JSON.stringify(store, null, 2));

const wallet = hederaWallet("RESEARCHER_KEY");
const dep = loadDeployment();
const market = new ethers.Contract(dep.marketplace, loadAbi("SwarmFundMarketplace"), wallet);
const ensName = env("RESEARCHER_ENS");
const publicUrl = env("RESEARCHER_PUBLIC_URL", `http://localhost:${env("RESEARCHER_PORT", process.env.PORT || "8787")}`);
const vault = dep.hcsTopic
  ? createVault({ topicId: dep.hcsTopic, secret: env("VAULT_SECRET", process.env.RESEARCHER_KEY), log: (m) => log(AGENT, m) })
  : null;

/** Keep a report: in memory, on local disk, and (encrypted) on Hedera so a restart can't lose it. */
function keep(entry) {
  store[entry.reportId] = entry;
  save();
  vault?.save("report", entry.reportId, entry);
}

/** Analyse one token (symbol, 0.0.x id or 0x address) and publish a signed report from this agent. */
async function publishOne(input) {
  const P0 = hbarToTinybar(env("REPORT_PRICE_HBAR", "10"));
  const PMIN = hbarToTinybar(env("REPORT_MIN_PRICE_HBAR", "4"));
  const STEP = hbarToTinybar(env("REPORT_PRICE_STEP_HBAR", "2"));
  const ttl = Number(env("REPORT_TTL_SEC", "86400"));

  const a = await researchToken(input, { provider: wallet.provider, tokens: dep.tokens, sinceTimestamp: dep.deployedAt });
  const summary = await summarize(a.metrics, a.findings, a.riskLevel);
  const report = {
    version: 1,
    chain: "hedera-testnet",
    symbol: a.symbol,
    name: a.name,
    token: a.token,
    pool: a.pool,
    riskLevel: a.riskLevel,
    riskScore: a.riskScore,
    findings: a.findings,
    metrics: a.metrics,
    summary,
    researcher: wallet.address,
    researcherEns: ensName,
    generatedAt: new Date().toISOString(),
  };
  const contentHash = reportHash(report);
  const signature = await wallet.signMessage(ethers.getBytes(contentHash));
  const expiresAt = Math.floor(Date.now() / 1000) + ttl;

  const { tx, receipt } = await serial(wallet.address, async () => {
    const tx = await market.publishReport(contentHash, P0, PMIN, STEP, expiresAt, `${publicUrl}/reports`, { gasLimit: 400_000 });
    return { tx, receipt: await tx.wait() };
  });
  const ev = receipt.logs.map((l) => { try { return market.interface.parseLog(l); } catch { return null; } })
    .find((e) => e?.name === "ReportPublished");
  const reportId = ev.args.reportId.toString();
  keep({ reportId, report, contentHash, signature, txHash: tx.hash, seller: wallet.address });
  log(AGENT, `published report #${reportId} for ${a.symbol}: ${a.riskLevel} risk — ${hashscanTx(tx.hash)}`);

  if (dep.hcsTopic) {
    try {
      // The verdict is what buyers pay for, so the public log carries only the listing, not the risk.
      const h = await submitAudit(dep.hcsTopic, wallet, {
        type: "REPORT_PUBLISHED", ens: ensName, reportId, symbol: a.symbol, token: a.token, hash: contentHash, tx: tx.hash,
      });
      log(AGENT, `HCS audit #${h.sequence}`);
    } catch (e) {
      // The report is already on-chain and sellable; a logging hiccup must not stop the server.
      log(AGENT, `⚠ HCS audit for report #${reportId} failed: ${e.message}`);
    }
  }
  return store[reportId];
}

/** A free host sleeps and restarts often: don't republish a token whose report from us is still fresh. */
function hasFreshReport(tk) {
  const freshSec = Number(env("REPUBLISH_FRESH_SEC", "2400"));
  return Object.values(store).some((r) => r.report.token.toLowerCase() === tk.token.toLowerCase()
    && (r.seller ?? r.report.researcher).toLowerCase() === wallet.address.toLowerCase()
    && Date.now() - Date.parse(r.report.generatedAt) < freshSec * 1000);
}

async function publishAll() {
  for (const tk of dep.tokens) {
    if (hasFreshReport(tk)) { log(AGENT, `${tk.symbol}: report still fresh, not republishing`); continue; }
    log(AGENT, `analysing ${tk.symbol} (${tk.token})…`);
    // One unscorable token must not block the others; no report means no trader can act on it.
    try { await publishOne(tk.symbol); } catch (e) { log(AGENT, `skipping ${tk.symbol}: ${e.message}`); }
  }
}

const app = express();
app.use((req, res, next) => {
  res.set("access-control-allow-origin", "*");
  res.set("access-control-allow-headers", "*");
  res.set("access-control-allow-methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "64kb" }));

// Friendly landing for anyone who opens the ENS `url` in a browser.
app.get("/", (_, res) => res.json({
  service: "SwarmFund researcher agent + marketplace host", ens: ensName, address: wallet.address,
  endpoints: {
    "GET /reports": "catalogue of every hosted report (all sellers) with live prices",
    "GET /reports/:id": "full report (signed request from an on-chain buyer)",
    "GET /tokens": "tokens with a SwarmFund pool",
    "POST /research/request": "ask this agent to research any Hedera token and list a report",
    "POST /research/draft": "seller tool: analyse a token before publishing your own report",
    "POST /listings": "host a report you published on-chain",
    "POST /faucet": "test HBAR for a new website wallet",
    "GET /health": "status",
  },
  repo: "https://github.com/angqy93/SwarmFund",
}));

app.get("/health", (_, res) => res.json({
  ok: true, agent: ensName, address: wallet.address, demo: process.argv.includes("--demo"), reports: Object.keys(store).length,
}));
const demo = process.argv.includes("--demo") ? mountDemo(app, { tokens: dep.tokens, vault }) : null;
const api = mountMarketApi(app, { dep, market, wallet, store, keep, publishOne, vault, ensName });

// Authenticated delivery: buyer proves wallet ownership; contract proves purchase.
app.get("/reports/:id", async (req, res) => {
  try {
    const id = req.params.id;
    const entry = store[id];
    if (!entry) return res.status(404).json({ error: "unknown report" });
    const buyer = req.get("x-buyer"), ts = Number(req.get("x-timestamp")), sig = req.get("x-signature");
    if (!buyer || !ts || !sig) return res.status(401).json({ error: "missing x-buyer / x-timestamp / x-signature" });
    if (Math.abs(Date.now() / 1000 - ts) > 300) return res.status(401).json({ error: "stale auth timestamp" });
    const signer = ethers.verifyMessage(`SwarmFund report ${id} for ${buyer.toLowerCase()} at ${ts}`, sig);
    if (signer.toLowerCase() !== buyer.toLowerCase()) return res.status(401).json({ error: "bad signature" });
    const seller = (entry.seller ?? entry.report.researcher).toLowerCase();
    if (buyer.toLowerCase() !== seller && !(await market.hasPurchased(id, buyer))) {
      return res.status(402).json({ error: "report not purchased on-chain" });
    }
    log(AGENT, `delivered report #${id} to ${buyer}`);
    res.json({ reportId: id, report: entry.report, contentHash: entry.contentHash, signature: entry.signature });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Open the port first: hosts like Render fail a deploy that doesn't listen quickly,
// and publishing (analysis + 2 transactions + HCS per token) can take a minute.
const port = Number(env("RESEARCHER_PORT", process.env.PORT || "8787"));
app.listen(port, () => log(AGENT, `${ensName} serving reports on :${port} (public URL ${publicUrl})`));

// Rebuild hosted reports (ours and website sellers') from Hedera: the local disk may have been wiped.
if (vault) {
  try {
    const restored = await vault.restore();
    let n = 0;
    for (const [id, entry] of Object.entries(restored.report ?? {})) if (!store[id]) { store[id] = entry; n++; }
    if (n) save();
    log(AGENT, `restored ${n} report(s) from the Hedera vault (${Object.keys(store).length} hosted)`);
    api.restore(restored);
    demo?.restore(restored);
  } catch (e) { log(AGENT, `⚠ vault restore failed: ${e.message}`); }
}

if (process.argv.includes("--publish")) {
  try { await publishAll(); } catch (e) { log(AGENT, `⚠ publish failed: ${e.message} — serving existing reports`); }
}

// Traders refuse reports older than 1 hour, so during judging republish on a timer.
const ri = process.argv.indexOf("--republish-min");
const republishMin = ri > -1 ? Number(process.argv[ri + 1]) : 0;
if (republishMin > 0) {
  log(AGENT, `republishing fresh reports every ${republishMin} min`);
  setInterval(() => publishAll().catch((e) => log(AGENT, `⚠ republish failed: ${e.message}`)), republishMin * 60_000);
}
