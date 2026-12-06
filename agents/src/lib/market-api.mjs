// Website-facing marketplace API, so a real user can take part from the browser:
//   POST /research/request  a buyer asks the researcher agent to research ANY Hedera token and list a report
//   POST /research/draft    a seller analyses a token with the SwarmFund analyser before publishing their own report
//   POST /listings          a seller who published on-chain hands over the report; we host it and deliver it to buyers
//   GET  /reports           catalogue of every hosted report (all sellers) with live prices — used by trader agents
//   GET  /tokens            tokens that have a SwarmFund pool (agents can trade these)
//   POST /faucet            test HBAR for a brand-new website wallet (once per wallet)
//   POST /rpc               JSON-RPC relay to Hedera for browsers that can't reach the public relay directly
// The user's wallet lives in their browser and signs every transaction itself; this server never holds it.
import { ethers } from "ethers";
import { env, hederaProvider, tinybarToHbar, log, serial, HEDERA_RPC_URL } from "./config.mjs";
import { reportHash, canonical } from "./research.mjs";
import { researchToken, resolveTokenInput } from "./anytoken.mjs";
import { summarize } from "./ai.mjs";
import { submitSigned } from "./hcs.mjs";
import { operatorKey } from "./demo.mjs";
import { mountNames } from "./names.mjs";

const AGENT = "market";
const RPC_METHODS = new Set([
  "eth_chainId", "net_version", "eth_blockNumber", "eth_getBalance", "eth_call", "eth_estimateGas", "eth_gasPrice",
  "eth_maxPriorityFeePerGas", "eth_feeHistory", "eth_getTransactionCount", "eth_sendRawTransaction",
  "eth_getTransactionReceipt", "eth_getTransactionByHash", "eth_getBlockByNumber", "eth_getCode",
]);

/** Fixed-window rate limiter: allow(key) → true while under `max` hits per `windowSec`. */
export function limiter(max, windowSec) {
  const hits = new Map();
  return (key) => {
    const now = Date.now(), w = hits.get(key);
    if (!w || now - w.start > windowSec * 1000) { hits.set(key, { start: now, n: 1 }); return true; }
    if (w.n >= max) return false;
    w.n++;
    return true;
  };
}

export const clientIp = (req) => String(req.get("x-forwarded-for") || req.ip || "").split(",")[0].trim();
const str = (v, max) => typeof v === "string" && v.length <= max;

/**
 * The analyser's evidence for a token: the on-chain facts a seller may not change. The server signs it when it
 * produces a draft; a seller's report must carry that signature, so a spam seller can't list invented findings —
 * only their verdict and note are theirs.
 */
export function evidenceOf({ token, symbol, name, pool, metrics, findings, riskLevel, riskScore, summary, at }) {
  const { analyser, ...m } = metrics ?? {};
  return { token: String(token).toLowerCase(), symbol, name: name ?? symbol, pool: pool ?? null, metrics: m, findings, riskLevel, riskScore, summary: summary ?? "", at };
}
export const evidenceHash = (e) => ethers.keccak256(ethers.toUtf8Bytes(canonical(e)));

/** Check a seller report's analyser attestation. Returns an error message, or null if it is genuine and recent. */
export function checkAttestation(report, analyserAddress, maxAgeSec = 6 * 3600) {
  const a = report.metrics?.analyser;
  if (!a?.signature || !a.at) return "report must include the SwarmFund analyser's signed evidence (use Analyse first)";
  if (Date.now() - Date.parse(a.at) > maxAgeSec * 1000) return "analyser evidence is too old — analyse the token again";
  const e = evidenceOf({ ...report, riskLevel: a.riskLevel, riskScore: a.riskScore, at: a.at });
  let signer;
  try { signer = ethers.verifyMessage(ethers.getBytes(evidenceHash(e)), a.signature); } catch { return "analyser signature invalid"; }
  if (signer.toLowerCase() !== analyserAddress.toLowerCase()) return "findings or metrics differ from the analyser's evidence";
  return null;
}

/** What a seller may put in a report. Returns an error message, or null if the report is acceptable. */
export const NOTE_MIN = 60;
export function checkReport(report, seller, { requireNote = false } = {}) {
  if (!report || typeof report !== "object") return "report missing";
  if (Buffer.byteLength(JSON.stringify(report)) > 16_000) return "report too large";
  if (report.chain !== "hedera-testnet") return "report.chain must be hedera-testnet";
  if (String(report.researcher).toLowerCase() !== seller.toLowerCase()) return "report.researcher must be the publishing wallet";
  if (!str(report.symbol, 24) || !report.symbol) return "report.symbol missing";
  if (!ethers.isAddress(report.token)) return "report.token must be an address";
  if (!["LOW", "MEDIUM", "HIGH"].includes(report.riskLevel)) return "report.riskLevel must be LOW, MEDIUM or HIGH";
  if (!Array.isArray(report.findings) || report.findings.length > 15 || !report.findings.every((f) => str(f, 400))) return "report.findings invalid";
  if (report.analystNote != null && !str(report.analystNote, 800)) return "analyst note too long (800 characters max)";
  if (requireNote) {
    const n = String(report.analystNote ?? "").trim();
    if (n.length < NOTE_MIN || new Set(n.toLowerCase().match(/[a-z0-9]+/g) ?? []).size < 8) {
      return `explain your verdict: at least ${NOTE_MIN} characters and 8 different words`;
    }
  }
  if (Number.isNaN(Date.parse(report.generatedAt))) return "report.generatedAt invalid";
  return null;
}

export function mountMarketApi(app, { dep, market, wallet, store, keep, publishOne, vault, ensName }) {
  const draftLimit = limiter(Number(env("DRAFTS_PER_HOUR", "10")), 3600);
  const listSellerLimit = limiter(Number(env("LISTINGS_PER_SELLER_PER_HOUR", "5")), 3600);
  const listIpLimit = limiter(Number(env("LISTINGS_PER_IP_PER_HOUR", "10")), 3600);
  const requestLimit = limiter(Number(env("REQUESTS_PER_HOUR", "6")), 3600);
  const faucetIpLimit = limiter(Number(env("FAUCET_PER_IP_PER_DAY", "4")), 86400);
  const rpcLimit = limiter(600, 60);
  const freshSec = Number(env("REQUEST_REUSE_SEC", "2700"));
  const faucetHbar = env("FAUCET_HBAR", "30");
  const faucetMin = Number(env("FAUCET_MIN_OPERATOR_HBAR", "80"));
  const fauceted = new Set();
  const inFlight = new Map(); // token address → Promise of a report being researched right now
  const draftCache = new Map(); // token address → { at, draft }

  const fail = (res, code, error) => res.status(code).json({ error });
  const names = mountNames(app, { vault, limiter, clientIp });

  // ---------------------------------------------------------------- tokens + catalogue
  app.get("/tokens", (_, res) => res.json(dep.tokens.map(({ symbol, name, token, pool }) => ({ symbol, name: name ?? symbol, token, pool }))));

  let catalogue = { at: 0, data: null };
  app.get("/reports", async (_, res) => {
    try {
      if (!catalogue.data || Date.now() - catalogue.at > 8000) {
        const entries = Object.values(store);
        const rows = await Promise.all(entries.map(async (r) => {
          let q;
          try { q = await market.quote(r.reportId); } catch { return null; } // e.g. a report from an older deployment
          const [price, next, expired] = q;
          const seller = r.seller ?? r.report.researcher;
          return {
            reportId: r.reportId, symbol: r.report.symbol, name: r.report.name ?? null, token: r.report.token, pool: r.report.pool ?? null,
            standard: r.report.metrics?.standard ?? "ERC-20", contentHash: r.contentHash,
            priceTinybar: price.toString(), priceHbar: tinybarToHbar(price), nextPurchaseNumber: Number(next), expired,
            generatedAt: r.report.generatedAt, seller, sellerEns: seller.toLowerCase() === wallet.address.toLowerCase() ? ensName : names.nameOf(seller),
            verifiedSeller: seller.toLowerCase() === wallet.address.toLowerCase(), // ENS-registered researcher
          };
        }));
        catalogue = { at: Date.now(), data: rows.filter(Boolean) };
      }
      res.json(catalogue.data);
    } catch (e) { fail(res, 500, e.message); }
  });

  // ---------------------------------------------------------------- buyer: "research this token for me"
  app.post("/research/request", async (req, res) => {
    let t;
    try { t = resolveTokenInput(req.body?.token, dep.tokens); } catch (e) { return fail(res, 400, e.message); }
    const key = t.token.toLowerCase();
    // A fresh report from this agent already exists: send the buyer there instead of publishing a duplicate.
    const existing = Object.values(store)
      .filter((r) => r.report.token.toLowerCase() === key && (r.seller ?? r.report.researcher).toLowerCase() === wallet.address.toLowerCase())
      .filter((r) => Date.now() - Date.parse(r.report.generatedAt) < freshSec * 1000)
      .sort((a, b) => Number(b.reportId) - Number(a.reportId))[0];
    if (existing) return res.json({ reportId: existing.reportId, symbol: existing.report.symbol, existing: true });
    if (!inFlight.has(key) && !requestLimit(clientIp(req))) return fail(res, 429, "too many research requests from you — try again later");
    try {
      if (!inFlight.has(key)) {
        log(AGENT, `research requested for ${req.body.token}`);
        inFlight.set(key, publishOne(req.body.token).finally(() => inFlight.delete(key)));
      }
      const entry = await inFlight.get(key);
      catalogue.at = 0;
      res.json({ reportId: entry.reportId, symbol: entry.report.symbol, existing: false });
    } catch (e) { fail(res, 422, e.shortMessage || e.message); }
  });

  // ---------------------------------------------------------------- seller: analyse before publishing
  app.post("/research/draft", async (req, res) => {
    const { token, address, ts, signature } = req.body ?? {};
    try {
      if (!ethers.isAddress(address)) return fail(res, 400, "address required");
      if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return fail(res, 401, "stale request — check your clock");
      const signer = ethers.verifyMessage(`SwarmFund draft ${token} for ${address.toLowerCase()} at ${ts}`, signature);
      if (signer.toLowerCase() !== address.toLowerCase()) return fail(res, 401, "bad signature");
      if (!draftLimit(address.toLowerCase())) return fail(res, 429, "draft limit reached for this wallet — try again in an hour");
      const t = resolveTokenInput(token, dep.tokens);
      const cached = draftCache.get(t.token.toLowerCase());
      if (cached && Date.now() - cached.at < 180_000) return res.json(cached.draft);
      const a = await researchToken(token, { provider: hederaProvider(), tokens: dep.tokens, sinceTimestamp: dep.deployedAt });
      const base = { ...a, name: a.name ?? a.symbol, pool: a.pool ?? null, summary: await summarize(a.metrics, a.findings, a.riskLevel), at: new Date().toISOString() };
      const evidenceSig = await wallet.signMessage(ethers.getBytes(evidenceHash(evidenceOf(base))));
      const draft = { ...base, attestation: { by: wallet.address, signature: evidenceSig } };
      draftCache.set(t.token.toLowerCase(), { at: Date.now(), draft });
      res.json(draft);
    } catch (e) { fail(res, 422, e.shortMessage || e.message); }
  });

  // ---------------------------------------------------------------- seller: host a report published on-chain
  app.post("/listings", async (req, res) => {
    const { reportId, report, signature, tx, hcs } = req.body ?? {};
    try {
      const id = String(reportId ?? "");
      if (!/^\d+$/.test(id)) return fail(res, 400, "reportId required");
      if (store[id]) return fail(res, 409, "report already hosted");
      const onChain = await market.getReport(id);
      const seller = onChain.researcher;
      if (seller === ethers.ZeroAddress) return fail(res, 404, "report not on-chain");
      const bad = checkReport(report, seller, { requireNote: true }) ?? checkAttestation(report, wallet.address);
      if (bad) return fail(res, 400, bad);
      if (!listSellerLimit(seller.toLowerCase()) || !listIpLimit(clientIp(req))) return fail(res, 429, "listing limit reached — try again later");
      const contentHash = reportHash(report);
      if (contentHash !== onChain.contentHash) return fail(res, 400, "report does not match the hash published on-chain");
      if (ethers.verifyMessage(ethers.getBytes(contentHash), signature).toLowerCase() !== seller.toLowerCase()) {
        return fail(res, 401, "report signature is not the publishing wallet's");
      }
      keep({ reportId: id, report, contentHash, signature, txHash: /^0x[0-9a-fA-F]{64}$/.test(tx ?? "") ? tx : null, seller });
      catalogue.at = 0;
      log(AGENT, `hosting report #${id} (${report.symbol}) from seller ${seller}`);

      // Public listing on HCS, signed by the seller (the server only pays the fee).
      let sequence = null;
      if (dep.hcsTopic && hcs?.body && hcs?.signature) {
        const b = hcs.body;
        const okBody = b.type === "REPORT_PUBLISHED" && String(b.reportId) === id && String(b.agent).toLowerCase() === seller.toLowerCase();
        let okSig = false;
        try { okSig = ethers.verifyMessage(JSON.stringify(b), hcs.signature).toLowerCase() === seller.toLowerCase(); } catch { /* bad sig */ }
        if (okBody && okSig) {
          try { sequence = (await submitSigned(dep.hcsTopic, b, hcs.signature)).sequence; }
          catch (e) { log(AGENT, `⚠ HCS listing for #${id} failed: ${e.message}`); }
        }
      }
      res.json({ ok: true, reportId: id, hcsSequence: sequence });
    } catch (e) { fail(res, 500, e.shortMessage || e.message); }
  });

  // ---------------------------------------------------------------- faucet for new website wallets
  const operator = (() => { try { return new ethers.Wallet(operatorKey(), hederaProvider()); } catch { return null; } })();
  app.post("/faucet", async (req, res) => {
    const address = req.body?.address;
    try {
      if (!operator) return fail(res, 503, "faucet not configured");
      if (!ethers.isAddress(address)) return fail(res, 400, "address required");
      const a = ethers.getAddress(address);
      if (fauceted.has(a)) return fail(res, 409, "this wallet already received test HBAR — get more at portal.hedera.com");
      if (!faucetIpLimit(clientIp(req))) return fail(res, 429, "faucet limit reached for today");
      fauceted.add(a);
      try {
        const tx = await serial(operator.address, async () => {
          const bal = Number(ethers.formatEther(await operator.provider.getBalance(operator.address)));
          if (bal < faucetMin) throw new Error("faucet is empty right now — use portal.hedera.com");
          const tx = await operator.sendTransaction({ to: a, value: ethers.parseEther(faucetHbar), gasLimit: 1_000_000 });
          await tx.wait();
          return tx;
        });
        vault?.save("faucet", a, { at: new Date().toISOString() });
        log(AGENT, `faucet: ${faucetHbar} HBAR → ${a}`);
        res.json({ ok: true, amountHbar: Number(faucetHbar), tx: tx.hash });
      } catch (e) {
        fauceted.delete(a); // failed: let them try again
        throw e;
      }
    } catch (e) { fail(res, 503, e.shortMessage || e.message); }
  });

  // ---------------------------------------------------------------- JSON-RPC relay
  app.post("/rpc", async (req, res) => {
    try {
      if (!rpcLimit(clientIp(req))) return fail(res, 429, "slow down");
      const calls = Array.isArray(req.body) ? req.body : [req.body];
      if (!calls.length || calls.length > 20 || !calls.every((c) => RPC_METHODS.has(c?.method))) return fail(res, 400, "method not allowed");
      const r = await fetch(HEDERA_RPC_URL, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req.body), signal: AbortSignal.timeout(30_000),
      });
      res.status(r.status).type("application/json").send(await r.text());
    } catch (e) { fail(res, 502, e.message); }
  });

  return {
    /** Called after the vault restore: remember which wallets already got test HBAR. */
    restore(restored) { for (const a of Object.keys(restored.faucet ?? {})) fauceted.add(a); names.restore(restored); catalogue.at = 0; },
  };
}
