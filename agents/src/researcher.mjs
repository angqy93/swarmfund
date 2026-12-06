// Researcher agent: analyses tokens on Hedera testnet, publishes signed reports to the
// SwarmFund marketplace, and serves the full report only to wallets that bought it.
//
//   node agents/researcher.mjs --publish     # analyse + publish fresh reports, then serve
//   node agents/researcher.mjs               # serve previously published reports
//   node agents/researcher.mjs --publish --republish-min 50   # judging window: keep reports < 1 h old
//   add --demo to let website visitors launch a fresh agent with one click (see lib/demo.mjs)
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { ethers } from "ethers";
import {
  AGENTS_DIR, env, hederaWallet, loadDeployment, loadAbi, hbarToTinybar, tinybarToHbar, hashscanTx, log,
} from "./lib/config.mjs";
import { analyzeToken, reportHash } from "./lib/research.mjs";
import { summarize } from "./lib/ai.mjs";
import { submitAudit } from "./lib/hcs.mjs";
import { mountDemo } from "./lib/demo.mjs";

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

async function publishAll() {
  const P0 = hbarToTinybar(env("REPORT_PRICE_HBAR", "10"));
  const PMIN = hbarToTinybar(env("REPORT_MIN_PRICE_HBAR", "4"));
  const STEP = hbarToTinybar(env("REPORT_PRICE_STEP_HBAR", "2"));
  const ttl = Number(env("REPORT_TTL_SEC", "86400"));

  for (const tk of dep.tokens) {
    log(AGENT, `analysing ${tk.symbol} (${tk.token})…`);
    let analysis;
    try {
      analysis = await analyzeToken({ provider: wallet.provider, token: tk.token, pool: tk.pool, sinceTimestamp: dep.deployedAt });
    } catch (e) {
      // One unscorable token must not block the others; no report means no trader can act on it.
      log(AGENT, `skipping ${tk.symbol}: ${e.message}`);
      continue;
    }
    const summary = await summarize(analysis.metrics, analysis.findings, analysis.riskLevel);
    const report = {
      version: 1,
      chain: "hedera-testnet",
      symbol: tk.symbol,
      token: tk.token,
      pool: tk.pool,
      riskLevel: analysis.riskLevel,
      riskScore: analysis.riskScore,
      findings: analysis.findings,
      metrics: analysis.metrics,
      summary,
      researcher: wallet.address,
      researcherEns: ensName,
      generatedAt: new Date().toISOString(),
    };
    const contentHash = reportHash(report);
    const signature = await wallet.signMessage(ethers.getBytes(contentHash));
    const expiresAt = Math.floor(Date.now() / 1000) + ttl;

    const tx = await market.publishReport(contentHash, P0, PMIN, STEP, expiresAt, `${publicUrl}/reports`, { gasLimit: 400_000 });
    const receipt = await tx.wait();
    const ev = receipt.logs.map((l) => { try { return market.interface.parseLog(l); } catch { return null; } })
      .find((e) => e?.name === "ReportPublished");
    const reportId = ev.args.reportId.toString();

    store[reportId] = { reportId, report, contentHash, signature, txHash: tx.hash };
    save();
    log(AGENT, `published report #${reportId} for ${tk.symbol}: ${analysis.riskLevel} risk — ${hashscanTx(tx.hash)}`);

    if (dep.hcsTopic) {
      try {
        const a = await submitAudit(dep.hcsTopic, wallet, {
          type: "REPORT_PUBLISHED", ens: ensName, reportId, symbol: tk.symbol,
          risk: analysis.riskLevel, score: analysis.riskScore, hash: contentHash, tx: tx.hash,
        });
        log(AGENT, `HCS audit #${a.sequence}`);
      } catch (e) {
        // The report is already on-chain and sellable; a logging hiccup must not stop the server.
        log(AGENT, `⚠ HCS audit for report #${reportId} failed: ${e.message}`);
      }
    }
  }
}

const app = express();
app.use((_, res, next) => { res.set("access-control-allow-origin", "*"); res.set("access-control-allow-headers", "*"); next(); });

// Friendly landing for anyone who opens the ENS `url` in a browser.
app.get("/", (_, res) => res.json({
  service: "SwarmFund researcher agent", ens: ensName, address: wallet.address,
  endpoints: { "GET /reports": "catalogue with live prices", "GET /reports/:id": "full report (signed request from an on-chain buyer)",
    "GET /health": "status", ...(process.argv.includes("--demo") ? { "GET /demo/status": "one-click demo status" } : {}) },
  repo: "https://github.com/angqy93/SwarmFund",
}));

app.get("/health", (_, res) => res.json({ ok: true, agent: ensName, address: wallet.address, demo: process.argv.includes("--demo") }));
if (process.argv.includes("--demo")) mountDemo(app, { tokens: dep.tokens });

// Public catalogue: metadata + live price, never the report content.
app.get("/reports", async (_, res) => {
  try {
    const out = [];
    for (const r of Object.values(store)) {
      let q;
      try { q = await market.quote(r.reportId); } catch { continue; } // e.g. a report from an older deployment
      const [price, next, expired] = q;
      out.push({
        reportId: r.reportId, symbol: r.report.symbol, token: r.report.token, pool: r.report.pool,
        contentHash: r.contentHash, priceTinybar: price.toString(), priceHbar: tinybarToHbar(price),
        nextPurchaseNumber: Number(next), expired, generatedAt: r.report.generatedAt,
      });
    }
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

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
    if (!(await market.hasPurchased(id, buyer))) return res.status(402).json({ error: "report not purchased on-chain" });
    log(AGENT, `delivered report #${id} to ${buyer}`);
    res.json({ reportId: id, report: entry.report, contentHash: entry.contentHash, signature: entry.signature });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Open the port first: hosts like Render fail a deploy that doesn't listen quickly,
// and publishing (analysis + 2 transactions + HCS per token) can take a minute.
const port = Number(env("RESEARCHER_PORT", process.env.PORT || "8787"));
app.listen(port, () => log(AGENT, `${ensName} serving reports on :${port} (public URL ${publicUrl})`));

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
