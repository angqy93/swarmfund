// The real-user side of SwarmFund: a wallet in your browser, a market of token research you can buy,
// a form to sell your own, and your account. Every action is a real Hedera testnet transaction signed
// in this browser; the researcher server only hosts reports and never sees your key.
// Chain data (reports, buyers, rebates) arrives from app.js through the "sf:data" event.
import { hbar, esc, priceAt } from "./lib/model.js";
import { reportHash, deliveryMessage, draftMessage, sellerReport, marketRows, myActivity, evidenceSigner } from "./lib/report.js";

const cfg = window.SWARMFUND_CONFIG;
const { ethers } = window;
const $ = (id) => document.getElementById(id);
const TINY = 100_000_000n;          // tinybar per HBAR (contract units)
const WEIBAR_PER_TINYBAR = 10_000_000_000n; // tx value through the JSON-RPC relay
const KEY_STORE = "sf.wallet.v1";
const REPORT_CACHE = "sf.reports.v1"; // + ":" + address — reports you unlocked, per wallet
const SAVED = "sf.wallets.v1";        // wallets you disconnected from, kept in this browser so you can reconnect
const MARKET_ABI = [
  "function buy(uint256 reportId) payable",
  "function publishReport(bytes32 contentHash, uint256 initialPrice, uint256 minPrice, uint256 priceStep, uint64 expiresAt, string uri) returns (uint256)",
  "function withdraw()",
  "function balances(address) view returns (uint256)",
  "function quote(uint256 reportId) view returns (uint256 price, uint32 nextPurchaseNumber, bool expired)",
  "function hasPurchased(uint256, address) view returns (bool)",
  "function getReport(uint256 reportId) view returns (tuple(address researcher, bytes32 contentHash, uint256 initialPrice, uint256 minPrice, uint256 priceStep, uint64 expiresAt, uint32 buyerCount, string uri))",
  "event ReportPublished(uint256 indexed reportId, address indexed researcher, bytes32 contentHash, uint256 initialPrice, uint256 minPrice, uint256 priceStep, uint64 expiresAt, string uri)",
];

const S = {
  // ENS (resolved in app.js) is the source of truth; config's URL only bridges the first seconds after load.
  reports: [], hcs: [], ens: new Map(), base: cfg.researcherUrl ?? null, loaded: false,
  wallet: null, provider: null, balance: null, earnings: 0n,
  verified: new Set(), // sellers with an ENS identity (the host vouches; ENS lookups add to it)
  sellerNames: new Map(), // seller address → ENS name the host vouches for (fallback when ENS lookups are slow)
  choose: null, // report id pre-selected in the "choose & confirm" panel
  hosted: null, // Set of report ids the host can deliver (from its catalogue); null until known
  detail: null, // token address / symbol open in the dialog
  draft: null,
};

// ------------------------------------------------------------------ small helpers
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const fmtH = (v) => Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
const toTiny = (h) => BigInt(Math.round(Number(h) * 1e8));
const me = () => S.wallet?.address ?? null;
const isMe = (a) => Boolean(a && me() && a.toLowerCase() === me().toLowerCase());
const ago = (d) => {
  if (!d) return "";
  const s = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : new Date(d).toLocaleDateString();
};
const txUrl = (h) => `https://hashscan.io/testnet/transaction/${h}`;
const who = (addr) => {
  if (isMe(addr)) return `<b class="you">you</b>`;
  const name = addr && (S.ens.get(addr.toLowerCase()) ?? S.sellerNames.get(addr.toLowerCase()));
  return name ? `<span class="ens-name" title="${esc(addr)}">${esc(name.split(".")[0])}<span class="ens-parent">.${esc(name.split(".").slice(1).join("."))}</span></span> <span class="badge-ok" title="Seller has an ENS identity">✓ verified</span>`
    : `<span class="mono" title="${esc(addr)}">${esc(short(addr))}</span> <span class="badge-new" title="No ENS identity: anyone can create a new wallet">new seller</span>`;
};
const riskBadge = (r) => (r ? `<span class="risk risk-${esc(r.toLowerCase())}">${esc(r)}</span>` : "");
const lock = `<span class="locked" title="Buy the report to see the verdict">🔒 locked</span>`;

function toast(html, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = html;
  $("toasts").append(el);
  setTimeout(() => el.classList.add("out"), 7000);
  setTimeout(() => el.remove(), 7600);
}

const refreshChain = () => window.dispatchEvent(new Event("sf:refresh"));
const errText = (e) => e?.shortMessage || e?.reason || e?.info?.error?.message || e?.message || String(e);

// ------------------------------------------------------------------ server (researcher agent, found on ENS)
/** The server's address comes from ENS (Sepolia), which can take a few seconds after the page loads. */
async function waitForBase(ms = 45_000) {
  const until = Date.now() + ms;
  while (!S.base && Date.now() < until) await new Promise((ok) => setTimeout(ok, 500));
  return S.base;
}

async function api(path, { method = "GET", body, timeoutMs = 90_000 } = {}) {
  if (!(await waitForBase())) throw new Error("Marketplace server not found on ENS yet — try again in a few seconds");
  const r = await fetch(`${S.base}${path}`, {
    method,
    headers: { "content-type": "application/json", "bypass-tunnel-reminder": "1" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `server answered ${r.status}`);
  return j;
}

// Free hosting sleeps when idle: wake it as soon as we know where it is.
let woke = false;
function wakeServer() {
  if (woke || !S.base) return;
  woke = true;
  fetch(`${S.base}/health`, { headers: { "bypass-tunnel-reminder": "1" } }).catch(() => { woke = false; });
}

/** Which reports the host can still deliver. Never offer one it can't: the buyer would pay for nothing. */
async function refreshHosted() {
  try {
    const list = await api("/reports", { timeoutMs: 60_000 });
    S.hosted = new Set(list.map((r) => String(r.reportId)));
    for (const r of list) {
      if (r.sellerEns && r.seller) S.sellerNames.set(r.seller.toLowerCase(), r.sellerEns);
      if (r.verifiedSeller && r.seller) S.verified.add(r.seller.toLowerCase());
    }
    renderAll();
  } catch { /* server asleep: keep the last known set */ }
  return S.hosted;
}
const isHosted = (id) => !S.hosted || S.hosted.has(String(id));

// ------------------------------------------------------------------ wallet (key lives in this browser only)
async function provider() {
  if (S.provider) return S.provider;
  const opts = { staticNetwork: true, cacheTimeout: -1 };
  const direct = new ethers.JsonRpcProvider(cfg.hederaRpc, 296, opts);
  try {
    await Promise.race([direct.send("eth_chainId", []), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 8000))]);
    S.provider = direct;
  } catch {
    if (!S.base) throw new Error("Can't reach Hedera from this browser");
    S.provider = new ethers.JsonRpcProvider(`${S.base}/rpc`, 296, opts); // relay through the researcher server
  }
  return S.provider;
}

async function loadWallet() {
  let key = null;
  try { key = localStorage.getItem(KEY_STORE); } catch { /* private mode */ }
  if (!key) return null;
  try { S.wallet = new ethers.Wallet(key, await provider()); } catch { S.wallet = new ethers.Wallet(key); }
  loadCache();
  return S.wallet;
}

async function createWallet() {
  const w = ethers.Wallet.createRandom();
  await useWallet(w.privateKey);
  toast(`Wallet created: <span class="mono">${short(w.address)}</span>`, "ok");
  await faucet();
  return S.wallet;
}

async function needWallet() {
  if (S.wallet) {
    if (!S.wallet.provider) S.wallet = S.wallet.connect(await provider());
    return S.wallet;
  }
  if (!confirm("You need a wallet to do this. Create a free test wallet in this browser now?")) throw new Error("No wallet");
  return createWallet();
}

const FAUCET_DONE = "sf.faucet.v1";
async function faucet() {
  try {
    toast("Getting you test HBAR… (the server may need ~30 s to wake up)");
    const r = await api("/faucet", { method: "POST", body: { address: me() }, timeoutMs: 120_000 });
    try { localStorage.setItem(FAUCET_DONE, me()); } catch { /* */ }
    toast(`Received <b>${r.amountHbar} test HBAR</b> · <a href="${txUrl(r.tx)}" target="_blank" rel="noopener">tx</a>`, "ok");
  } catch (e) {
    toast(`Faucet: ${esc(errText(e))}. You can also get free test HBAR at <a href="https://portal.hedera.com" target="_blank" rel="noopener">portal.hedera.com</a>.`, "bad");
  }
  await refreshBalance();
}

async function refreshBalance() {
  if (!S.wallet) return;
  try {
    const p = await provider();
    const m = new ethers.Contract(cfg.marketplace, MARKET_ABI, p);
    const [bal, earn] = await Promise.all([p.getBalance(me()), m.balances(me())]);
    S.balance = Number(ethers.formatEther(bal));
    S.earnings = earn;
  } catch { /* keep last value */ }
  renderChip();
  if (current() === "wallet") renderWallet();
}

async function send(label, fn) {
  const w = await needWallet();
  const m = new ethers.Contract(cfg.marketplace, MARKET_ABI, w);
  const tx = await fn(m);
  toast(`${label}: waiting for Hedera… <a href="${txUrl(tx.hash)}" target="_blank" rel="noopener">tx</a>`);
  const receipt = await tx.wait();
  if (receipt.status !== 1) throw new Error(`${label} failed on-chain`);
  return { tx, receipt, market: m };
}

// ------------------------------------------------------------------ reports you own
const cache = {};
const cacheKey = () => `${REPORT_CACHE}:${(me() ?? "none").toLowerCase()}`;
const saveCache = () => { if (me()) try { localStorage.setItem(cacheKey(), JSON.stringify(cache)); } catch { /* full */ } };
function loadCache() {
  Object.keys(cache).forEach((k) => delete cache[k]);
  if (!me()) return;
  try { Object.assign(cache, JSON.parse(localStorage.getItem(cacheKey()) || "{}")); } catch { /* */ }
}
const savedWallets = () => { try { return JSON.parse(localStorage.getItem(SAVED) || "[]"); } catch { return []; } };
const setSaved = (list) => { try { localStorage.setItem(SAVED, JSON.stringify(list)); } catch { /* */ } };

/** Switch the active wallet (null = disconnected). The key never leaves this browser. */
async function useWallet(key) {
  if (key) {
    try { localStorage.setItem(KEY_STORE, key); } catch { /* */ }
    S.wallet = new ethers.Wallet(key, await provider().catch(() => null));
    setSaved(savedWallets().filter((w) => w.address !== S.wallet.address)); // active, so not in the "reconnect" list
  } else {
    try { localStorage.removeItem(KEY_STORE); } catch { /* */ }
    S.wallet = null;
  }
  S.balance = null; S.earnings = 0n; S.choose = null;
  loadCache();
  renderAll();
  if (S.wallet) refreshBalance();
}

function disconnect() {
  if (!S.wallet) return;
  const list = savedWallets().filter((w) => w.address !== S.wallet.address);
  list.unshift({ address: S.wallet.address, key: S.wallet.privateKey, at: new Date().toISOString() });
  setSaved(list.slice(0, 10));
  const was = S.wallet.address;
  useWallet(null);
  toast(`Disconnected <span class="mono">${short(was)}</span>. Reconnect any time from My wallet.`);
}
const owned = () => new Set([
  ...Object.keys(cache),
  ...S.reports.filter((r) => isMe(r.researcher) || r.buyers.some((b) => isMe(b.buyer))).map((r) => String(r.reportId)),
]);

/** Download a report you bought (or sold) and check it against Hedera before showing it. */
async function unlock(r) {
  if (cache[r.reportId]) return cache[r.reportId];
  const w = await needWallet();
  // The report's own host (from the chain) first; the marketplace host if that one is unreachable.
  const own = /^https:\/\//.test(r.uri ?? "") ? r.uri.replace(/\/+$/, "") : null;
  const hosts = [...new Set([own, `${S.base}/reports`].filter(Boolean))];
  const ts = Math.floor(Date.now() / 1000);
  const sig = await w.signMessage(deliveryMessage(r.reportId, me(), ts));
  let res, lastErr;
  for (const h of hosts) {
    try {
      res = await fetch(`${h}/${r.reportId}`, {
        headers: { "x-buyer": me(), "x-timestamp": String(ts), "x-signature": sig, "bypass-tunnel-reminder": "1" },
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) break;
    } catch (e) { lastErr = e; res = null; }
  }
  if (!res) throw new Error(`report host unreachable (${errText(lastErr)})`);
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `report server answered ${res.status}`);
  const hash = reportHash(ethers, j.report);
  const onChain = r.contentHash ?? (await new ethers.Contract(cfg.marketplace, MARKET_ABI, await provider()).getReport(r.reportId)).contentHash;
  const verified = {
    hash: hash === onChain,
    signature: ethers.verifyMessage(ethers.getBytes(hash), j.signature).toLowerCase() === String(r.researcher).toLowerCase(),
  };
  cache[r.reportId] = { report: j.report, verified, at: Date.now() };
  saveCache();
  return cache[r.reportId];
}

// ------------------------------------------------------------------ tabs
const TABS = ["market", "sell", "wallet", "live"];
const current = () => (TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "market");
function showTab() {
  const t = current();
  for (const x of TABS) $(`tab-${x}`).hidden = x !== t;
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.dataset.tab === t ? "page" : "false"));
  if (t === "wallet") renderWallet();
  if (t === "sell") renderSellMine();
}
window.addEventListener("hashchange", showTab);

// ------------------------------------------------------------------ market table
function rows() {
  return marketRows(cfg.tokens ?? [], S.reports, { me: me(), owned: owned(), hosted: S.hosted, verified: S.verified });
}

function renderMarket() {
  const list = rows();
  $("market-count").textContent = `${list.length} tokens · ${S.reports.length} reports`;
  $("token-list").innerHTML = list.map((r) => `<option value="${esc(r.symbol)}">${esc(r.name)}</option>`).join("");
  if (!S.loaded) return;
  $("market-rows").innerHTML = list.map((row) => {
    const mine = row.mine[0];
    const verdict = mine && cache[mine.reportId] ? riskBadge(cache[mine.reportId].report.riskLevel) : mine ? `<span class="muted small">owned</span>` : row.best ? lock : "—";
    const research = row.best
      ? `${row.liveCount} live report${row.liveCount > 1 ? "s" : ""}${row.sellers > 1 ? ` · ${row.sellers} sellers` : ""}<br><span class="muted small">latest by ${who(row.latest.researcher)}</span>`
      : `<span class="muted">no report for sale</span>`;
    const action = mine ? `<button class="btn btn-sm" data-open="${esc(row.token ?? row.symbol)}">Open</button>`
      : row.best ? `<button class="btn btn-sm btn-gold" data-buy="${esc(row.best.reportId)}">Buy · ${hbar(row.best.currentPrice)} HBAR</button>`
      : `<button class="btn btn-sm" data-request="${esc(row.token ?? row.symbol)}">Request report</button>`;
    return `<tr class="mrow" data-open="${esc(row.token ?? row.symbol)}" tabindex="0">
      <td><b>${esc(row.symbol)}</b> <span class="muted">${esc(row.name)}</span><br>
        <span class="tag ${row.tradable ? "tag-ok" : ""}">${row.tradable ? "agents can trade" : "research only"}</span></td>
      <td>${research}</td>
      <td class="num">${row.best ? `<b>${hbar(row.best.currentPrice)}</b> <span class="muted small">for #${row.best.nextPurchase}</span>` : "—"}</td>
      <td class="num">${row.buyers}</td>
      <td>${verdict}</td>
      <td class="act-cell">${action}</td></tr>`;
  }).join("") || `<tr><td colspan="6" class="muted">No tokens yet.</td></tr>`;
}

function findRow(key) {
  const k = String(key).toLowerCase();
  return rows().find((r) => String(r.token ?? "").toLowerCase() === k || r.symbol.toLowerCase() === k || r.name.toLowerCase() === k);
}

// ------------------------------------------------------------------ token detail dialog
function openDetail(key, { keepChoice = false } = {}) {
  if (!keepChoice) S.choose = null;
  S.detail = key;
  renderDetail();
  if (!$("detail").open) $("detail").showModal();
}

function scheduleText(r) {
  const next = [0, 1, 2].map((i) => hbar(priceAt(r.p0, r.pMin, r.step, r.nextPurchase + i)));
  return `Next buyers pay ${next.join(" → ")} HBAR`;
}

function renderDetail() {
  const row = findRow(S.detail);
  if (!row) { $("detail-body").innerHTML = `<p class="muted">Token not found.</p>`; return; }
  $("detail-title").innerHTML = `${esc(row.symbol)} <span class="muted">${esc(row.name)}</span>`;
  const own = owned();
  // Hidden: expired, or content the host can no longer deliver (even if you own it — there's nothing to open).
  const usable = (r) => Boolean(cache[r.reportId]) || (isHosted(r.reportId) && (own.has(String(r.reportId)) || !r.expired));
  const all = [...row.reports].sort((a, b) => (usable(b) - usable(a)) || Number(b.reportId) - Number(a.reportId));
  const reports = all.filter(usable);
  const hidden = all.length - reports.length;
  const items = reports.map((r) => {
    const mine = own.has(String(r.reportId));
    const myBuy = r.buyers.find((b) => isMe(b.buyer));
    const c = cache[r.reportId];
    return `<article class="rep ${r.expired ? "rep-expired" : ""}">
      <header>
        <div><b>Report #${esc(r.reportId)}</b> by ${who(r.researcher)} <span class="muted small">· ${esc(ago(r.at))}</span></div>
        <div>${c ? riskBadge(c.report.riskLevel) : mine ? "" : lock}</div>
      </header>
      <p class="muted small">${r.buyers.length} buyer${r.buyers.length === 1 ? "" : "s"} · seller earned ${hbar(r.researcherRevenue)} HBAR
        ${r.expired ? " · <b>expired</b>" : ` · ${scheduleText(r)}`}
        ${myBuy ? ` · you paid ${hbar(myBuy.paid)}, got back <b class="green">${hbar(myBuy.rebates)}</b>` : ""}</p>
      <div class="rep-actions">
        ${mine ? `<button class="btn btn-sm" data-unlock="${esc(r.reportId)}">${c ? "Show report" : "Download & verify"}</button>
`
          : r.expired ? "" : !isHosted(r.reportId) ? `<span class="muted small">no longer available from its host</span>`
          : `<button class="btn btn-sm btn-gold" data-buy="${esc(r.reportId)}">Buy for ${hbar(r.currentPrice)} HBAR</button>`}
        ${r.tx ? `<a class="tx" href="${txUrl(r.tx)}" target="_blank" rel="noopener">on HashScan ↗</a>` : ""}
      </div>
      <div class="rep-body" id="rep-${esc(r.reportId)}">${c ? reportView(c) : ""}</div>
    </article>`;
  }).join("");
  const buyable = reports.filter((r) => !own.has(String(r.reportId)) && !r.expired && isHosted(r.reportId) && !isMe(r.researcher))
    .sort((a, b) => (S.verified.has(String(b.researcher).toLowerCase()) - S.verified.has(String(a.researcher).toLowerCase()))
      || (a.currentPrice < b.currentPrice ? -1 : a.currentPrice > b.currentPrice ? 1 : Number(b.reportId) - Number(a.reportId)));
  const pick = S.choose && buyable.find((r) => String(r.reportId) === String(S.choose)) ? String(S.choose) : null;
  const chooser = pick ? `<form id="choose" class="choose">
      <h3>Choose a report to buy</h3>
      ${buyable.map((r) => `<label class="opt"><input type="radio" name="pick" value="${esc(r.reportId)}" ${String(r.reportId) === pick ? "checked" : ""}>
        <span><b>Report #${esc(r.reportId)}</b> by ${who(r.researcher)} · <span class="muted">${esc(ago(r.at))}</span><br>
        <span class="small muted">${r.buyers.length} buyer${r.buyers.length === 1 ? "" : "s"} so far · you'd be buyer #${r.nextPurchase} · later buyers pay ${hbar(priceAt(r.p0, r.pMin, r.step, r.nextPurchase + 1))} → ${hbar(priceAt(r.p0, r.pMin, r.step, r.nextPurchase + 2))}</span></span>
        <b class="opt-price">${hbar(r.currentPrice)} HBAR</b></label>`).join("")}
      <p class="small" id="choose-sum"></p>
      <div class="rep-actions"><button type="submit" class="btn btn-gold">Confirm purchase</button><button type="button" class="btn" data-cancel>Cancel</button></div>
    </form>` : "";
  const tokenLine = row.token ? `<a class="mono small" href="https://hashscan.io/testnet/${row.tradable ? "contract" : "token"}/${esc(row.token)}" target="_blank" rel="noopener">${esc(row.token)}</a>` : "";
  $("detail-body").innerHTML = `
    <p class="small">${tokenLine} · <span class="tag ${row.tradable ? "tag-ok" : ""}">${row.tradable ? "has a SwarmFund pool: agents can trade it" : "research only"}</span></p>
    ${chooser}
    <div class="explain small">Buy early, pay least: each report gets cheaper with every buyer, and <b>40% of later sales is paid back to earlier buyers</b> (up to what they paid). The verdict is locked until you buy.</div>
    ${items || `<p class="muted">No research for sale right now — ask the researcher agent for a fresh report.</p>`}

    <div class="rep-actions">
      <button class="btn btn-sm" data-request="${esc(row.token ?? row.symbol)}">Ask the researcher agent for a fresh report</button>
      <a class="btn btn-sm" href="#sell" data-sell="${esc(row.token ?? row.symbol)}">Sell your own report</a>
    </div>`;
}

const METRIC_LABEL = {
  standard: "Token standard", tokenId: "Hedera token id", totalSupply: "Total supply", holders: "Holders", topHolder: "Largest holder",
  topHolderPct: "Largest holder %", mintAuthorityEnabled: "Can mint more", liquidityHbar: "Pool liquidity",
  liquidityLocked: "Liquidity locked", adminKey: "Admin key", supplyKey: "Supply (mint) key", freezeKey: "Freeze key",
  wipeKey: "Wipe key", pauseKey: "Pause key", kycKey: "KYC key", customFees: "Custom fees", supplyType: "Supply type",
  treasury: "Treasury", paused: "Paused",
};
const showVal = (v) => (v === true ? "yes" : v === false ? "no" : v == null || v === "" ? "—" : esc(String(v)));
function metricVal(k, v, m) {
  if (k === "totalSupply" && v != null) {
    const dec = m.standard === "HTS" ? Number(m.decimals ?? 0) : 18;
    try { return esc(Number(ethers.formatUnits(BigInt(v), dec)).toLocaleString(undefined, { maximumFractionDigits: 2 })); } catch { /* fall through */ }
  }
  if (k === "topHolderPct" && v != null) return `${esc(v)}%`;
  if (k === "liquidityHbar" && v != null) return `${esc(fmtH(v))} HBAR`;
  return showVal(v);
}

/** LLM summaries sometimes carry **markdown**: show bold as bold, drop headings/bullets markers. */
const plain = (t) => esc(String(t).replace(/^#+\s*/gm, "").replace(/^\s*[-*]\s+/gm, "")).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*/g, "");

function reportView({ report: rp, verified }) {
  const m = rp.metrics ?? {};
  const metrics = Object.keys(METRIC_LABEL).filter((k) => k in m).map((k) => `<div><dt>${METRIC_LABEL[k]}</dt><dd>${metricVal(k, m[k], m)}</dd></div>`).join("");
  const overruled = m.analyser && m.analyser.riskLevel !== rp.riskLevel
    ? `<p class="small muted">The automatic analyser said ${riskBadge(m.analyser.riskLevel)}; the seller's verdict is ${riskBadge(rp.riskLevel)}.</p>` : "";
  return `<div class="report-view">
    <p class="verdict">Verdict ${riskBadge(rp.riskLevel)} <span class="muted small">score ${esc(rp.riskScore ?? "—")}/100 · ${esc(ago(rp.generatedAt))}</span></p>
    <p class="checks small"><span class="${verified.hash ? "green" : "red"}">${verified.hash ? "✓" : "✗"} matches the fingerprint on Hedera</span>
      <span class="${verified.signature ? "green" : "red"}">${verified.signature ? "✓" : "✗"} signed by the seller</span>
      ${m.analyser ? (() => { const by = evidenceSigner(ethers, rp); return by ? `<span class="green">✓ findings signed by the analyser (${who(by)})</span>` : `<span class="red">✗ findings not backed by the analyser</span>`; })() : ""}</p>
    ${rp.analystNote ? `<blockquote class="note">“${esc(rp.analystNote)}”<cite>— seller's note</cite></blockquote>` : ""}
    ${rp.summary ? `<p><span class="muted small">${m.analyser ? "Analyser summary" : "Summary"}:</span> ${plain(rp.summary)}</p>` : ""}
    ${overruled}
    <ul class="findings">${(rp.findings ?? []).map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
    ${metrics ? `<dl class="metrics">${metrics}</dl>` : ""}
  </div>`;
}

// ------------------------------------------------------------------ actions
/** Buy buttons open a "choose & confirm" panel: pick among the token's reports, see the price, then confirm. */
function chooseReport(reportId) {
  const r = S.reports.find((x) => String(x.reportId) === String(reportId));
  if (!r) return;
  S.choose = String(reportId);
  openDetail(r.token ?? r.symbol, { keepChoice: true });
  $("detail").querySelector("#choose")?.scrollIntoView({ block: "start" });
  updateChooseSummary();
}

function updateChooseSummary() {
  const id = document.querySelector('#choose input[name="pick"]:checked')?.value;
  const r = id && S.reports.find((x) => String(x.reportId) === id);
  if (!r || !$("choose-sum")) return;
  $("choose-sum").innerHTML = `You pay <b class="gold">${hbar(r.currentPrice)} HBAR</b> now for report #${esc(r.reportId)}. As later buyers arrive you get up to <b class="green">${hbar(r.currentPrice)} HBAR</b> back (40% of each later sale, split among earlier buyers).`
    + (S.balance !== null ? ` <span class="muted">Your balance: ${fmtH(S.balance)} HBAR.</span>` : "");
}
document.addEventListener("change", (ev) => { if (ev.target.name === "pick") { S.choose = ev.target.value; updateChooseSummary(); } });
document.addEventListener("submit", (ev) => {
  if (ev.target.id !== "choose") return;
  ev.preventDefault();
  const id = ev.target.querySelector('input[name="pick"]:checked')?.value;
  if (!id) return;
  S.choose = null;
  buy(id, ev.target.querySelector('button[type="submit"]'));
});
async function buy(reportId, btn) {
  const r = S.reports.find((x) => String(x.reportId) === String(reportId));
  if (!r) return;
  if (isMe(r.researcher)) return toast("That's your own report.", "bad");
  try {
    if (btn) btn.disabled = true;
    await needWallet();
    const m = new ethers.Contract(cfg.marketplace, MARKET_ABI, await provider());
    if (await m.hasPurchased(r.reportId, me())) { toast("You already own this report — opening it."); return showReport(r.reportId); }
    // Pay only if the host can deliver it right now.
    const hosted = await refreshHosted();
    if (!hosted) throw new Error("the report host isn't answering — try again in a moment (nothing was charged)");
    if (!hosted.has(String(r.reportId))) throw new Error("this report is no longer available from its host (nothing was charged)");
    const [price, , expired] = await m.quote(r.reportId); // the live price: someone may have bought meanwhile
    if (expired) throw new Error("this report has expired");
    await refreshBalance();
    const need = Number(price) / 1e8 + 1;
    if (S.balance !== null && S.balance < need) throw new Error(`you need about ${fmtH(need)} HBAR (you have ${fmtH(S.balance)}) — open My wallet to top up`);
    await send(`Buying report #${r.reportId}`, (mk) => mk.buy(r.reportId, { value: price * WEIBAR_PER_TINYBAR, gasLimit: 900_000 }));
    toast(`Bought report #${r.reportId} for <b>${hbar(price)} HBAR</b>. Downloading…`, "ok");
    refreshChain();
    refreshBalance();
    openDetail(r.token ?? r.symbol);
    try {
      const c = await unlock(r);
      toast(`Verdict: ${riskBadge(c.report.riskLevel)} — ${c.verified.hash && c.verified.signature ? "verified against Hedera" : "⚠ verification failed"}`, c.verified.hash ? "ok" : "bad");
      renderDetail();
    } catch (e) {
      // The purchase is done and recorded on-chain: never invite a second payment.
      toast(`Purchase confirmed, but the download failed: ${esc(errText(e))}. Press <b>Download &amp; verify</b> to retry — you won't be charged again.`, "bad");
    }
  } catch (e) {
    if (errText(e) !== "No wallet") toast(`Couldn't buy: ${esc(errText(e))}`, "bad");
  } finally { if (btn) btn.disabled = false; }
}

async function showReport(reportId, btn) {
  const r = S.reports.find((x) => String(x.reportId) === String(reportId));
  try {
    if (btn) { btn.disabled = true; btn.textContent = "Verifying…"; }
    await unlock(r);
    renderDetail();
    renderMarket();
  } catch (e) {
    toast(`Couldn't open the report: ${esc(errText(e))}`, "bad");
    if (btn) { btn.disabled = false; btn.textContent = "Download & verify"; }
  }
}

async function requestReport(token, btn) {
  const label = btn?.textContent;
  try {
    if (btn) { btn.disabled = true; btn.textContent = "Researching… (up to a minute)"; }
    wakeServer();
    const r = await api("/research/request", { method: "POST", body: { token }, timeoutMs: 150_000 });
    toast(r.existing ? `A fresh report on ${esc(r.symbol)} already exists: #${esc(r.reportId)}` : `The researcher agent published report #${esc(r.reportId)} on <b>${esc(r.symbol)}</b>`, "ok");
    // Wait until the mirror node shows it, then open it.
    for (let i = 0; i < 12 && !S.reports.some((x) => String(x.reportId) === String(r.reportId) && x.symbol); i++) {
      refreshChain();
      await new Promise((ok) => setTimeout(ok, 3000));
    }
    const rep = S.reports.find((x) => String(x.reportId) === String(r.reportId));
    $("market-found").innerHTML = "";
    openDetail(rep?.token ?? token);
  } catch (e) {
    toast(`Research failed: ${esc(errText(e))}`, "bad");
  } finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
}

// ------------------------------------------------------------------ search
$("market-search").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const q = $("market-q").value.trim();
  if (!q) return;
  const row = findRow(q);
  if (row) { $("market-found").innerHTML = ""; return openDetail(row.token ?? row.symbol); }
  const looksLikeToken = /^0\.0\.\d+$/.test(q) || ethers.isAddress(q);
  $("market-found").innerHTML = looksLikeToken
    ? `<div class="card found">
        <p><b class="mono">${esc(q)}</b> has no research yet.</p>
        <p class="muted small">Ask the SwarmFund researcher agent to analyse it (admin, mint, freeze and wipe keys, fees, holder concentration, liquidity) and list a report you can buy — or research it yourself and sell your verdict.</p>
        <div class="rep-actions"><button class="btn btn-gold" data-request="${esc(q)}">Ask the researcher agent</button>
        <a class="btn" href="#sell" data-sell="${esc(q)}">Research &amp; sell it myself</a></div></div>`
    : `<div class="card found"><p>No token matches “${esc(q)}”. Try a symbol from the list, or paste a Hedera token id like <span class="mono">0.0.429274</span>.</p></div>`;
});

// ------------------------------------------------------------------ sell
function selectedVerdict() { return document.querySelector('input[name="verdict"]:checked')?.value; }

function renderSchedule() {
  const p0 = Number($("sell-p0").value), step = Number($("sell-step").value), min = Number($("sell-min").value);
  const ok = p0 > 0 && min > 0 && min <= p0 && step >= 0;
  const seq = ok ? [1, 2, 3, 4, 5].map((n) => fmtH(Math.max(min, p0 - step * (n - 1)))) : [];
  $("sell-schedule").textContent = ok
    ? `Buyers pay ${seq.join(" → ")} … HBAR. You get 90% of the first sale and 50% of every later one; 40% goes back to earlier buyers.`
    : "The floor must be above 0 and not above the first price.";
  $("sell-go").disabled = !ok;
}
["sell-p0", "sell-step", "sell-min"].forEach((id) => $(id).addEventListener("input", renderSchedule));

$("sell-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const token = $("sell-token").value.trim();
  if (!token) return;
  $("sell-publish").hidden = true;
  $("sell-draft").hidden = true;
  $("sell-analyse").disabled = true;
  $("sell-msg").textContent = "Analysing on Hedera… (waking the server can take ~30 s)";
  try {
    const w = await needWallet();
    const ts = Math.floor(Date.now() / 1000);
    const signature = await w.signMessage(draftMessage(token, w.address, ts));
    const d = await api("/research/draft", { method: "POST", body: { token, address: w.address, ts, signature }, timeoutMs: 120_000 });
    S.draft = d;
    $("sell-msg").textContent = "";
    $("sell-draft").hidden = false;
    $("sell-draft").innerHTML = `<div class="draft">
      <p><b>${esc(d.symbol)}</b> <span class="muted">${esc(d.name ?? "")}</span> · analyser says ${riskBadge(d.riskLevel)} <span class="muted small">score ${esc(d.riskScore)}/100</span></p>
      <ul class="findings">${d.findings.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
      <p class="muted small">This draft is only visible to you. Agree or overrule it below — your verdict is what buyers pay for.</p></div>`;
    document.querySelector(`input[name="verdict"][value="${d.riskLevel}"]`).checked = true;
    $("sell-publish").hidden = false;
    $("sell-steps").hidden = true;
    renderSchedule();
  } catch (e) {
    $("sell-msg").textContent = errText(e) === "No wallet" ? "" : `Couldn't analyse: ${errText(e)}`;
  } finally { $("sell-analyse").disabled = false; }
});

$("sell-go").addEventListener("click", async () => {
  const d = S.draft;
  if (!d) return;
  const steps = $("sell-steps");
  steps.hidden = false;
  const step = (i, state, text) => {
    const li = steps.children[i];
    li.className = state;
    if (text) li.querySelector("span").innerHTML = text;
  };
  steps.innerHTML = ["Sign the report with your wallet", "Publish its fingerprint + price on Hedera", "Hand the report to the host", "Announce the listing on HCS"]
    .map((t) => `<li><span>${t}</span></li>`).join("");
  $("sell-go").disabled = true;
  try {
    const w = await needWallet();
    await refreshBalance();
    if (S.balance !== null && S.balance < 2) throw new Error("you need about 2 HBAR for the transaction fee — open My wallet to top up");
    const report = sellerReport(d, { seller: w.address, riskLevel: selectedVerdict(), note: $("sell-note").value });
    step(0, "doing");
    const contentHash = reportHash(ethers, report);
    const signature = await w.signMessage(ethers.getBytes(contentHash));
    step(0, "done");

    step(1, "doing");
    const p0 = toTiny($("sell-p0").value), pMin = toTiny($("sell-min").value), pStep = toTiny($("sell-step").value);
    const expiresAt = Math.floor(Date.now() / 1000) + Number($("sell-ttl").value);
    const { tx, receipt, market } = await send("Publishing", (m) => m.publishReport(contentHash, p0, pMin, pStep, expiresAt, `${S.base}/reports`, { gasLimit: 400_000 }));
    const ev = receipt.logs.map((l) => { try { return market.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "ReportPublished");
    const reportId = ev.args.reportId.toString();
    step(1, "done", `Published as report <b>#${reportId}</b> · <a href="${txUrl(tx.hash)}" target="_blank" rel="noopener">tx</a>`);

    step(2, "doing");
    const body = { type: "REPORT_PUBLISHED", reportId, symbol: report.symbol, name: report.name, token: report.token, hash: contentHash, tx: tx.hash, agent: w.address, at: new Date().toISOString() };
    const hcsSig = await w.signMessage(JSON.stringify(body));
    const res = await api("/listings", { method: "POST", body: { reportId, report, signature, tx: tx.hash, hcs: { body, signature: hcsSig } } });
    step(2, "done");
    step(3, res.hcsSequence ? "done" : "warn", res.hcsSequence ? `Listed on HCS #${res.hcsSequence}` : "HCS announcement failed — the report is still for sale");
    cache[reportId] = { report, verified: { hash: true, signature: true }, at: Date.now() };
    saveCache();
    toast(`Report #${reportId} on <b>${esc(report.symbol)}</b> is for sale. You earn on every purchase.`, "ok");
    S.draft = null;
    refreshChain();
    refreshBalance();
  } catch (e) {
    const i = [...steps.children].findIndex((li) => li.className === "doing");
    if (i >= 0) step(i, "fail", `${steps.children[i].querySelector("span").textContent} — ${esc(errText(e))}`);
    else toast(esc(errText(e)), "bad");
  } finally { $("sell-go").disabled = false; }
});

function renderSellMine() {
  if (!me()) { $("sell-mine").innerHTML = `<p class="muted small">Create a wallet to start selling.</p><button class="btn" data-create>Create wallet</button>`; return; }
  const { sold, sales } = myActivity(S.reports, me());
  $("sell-mine").innerHTML = sold.length
    ? `<p class="small">Earned so far: <b class="gold">${hbar(sales)} HBAR</b></p>` + sold.slice().reverse().map((r) =>
      `<div class="mine"><div><b>${esc(r.symbol ?? "?")}</b> #${esc(r.reportId)} <span class="muted small">${r.expired ? "expired" : `next pays ${hbar(r.currentPrice)}`}</span></div>
       <div class="small">${r.buyers.length} buyer${r.buyers.length === 1 ? "" : "s"} · <b class="gold">${hbar(r.researcherRevenue)} HBAR</b></div></div>`).join("")
    : `<p class="muted small">No reports yet. Analyse a token on the left and publish your verdict.</p>`;
}

// ------------------------------------------------------------------ wallet tab + chip
function renderChip() {
  const c = $("wallet-chip");
  if (!me()) { c.textContent = savedWallets().length ? "Connect wallet" : "Create wallet"; c.classList.remove("has"); return; }
  c.classList.add("has");
  c.innerHTML = `<span class="mono">${short(me())}</span> <b>${S.balance === null ? "…" : fmtH(S.balance)}</b> HBAR`;
}

function renderWallet() {
  const el = $("wallet-body");
  if (!me()) {
    el.innerHTML = `<div class="card wallet-empty">
      <h2 id="wallet-title">Your SwarmFund wallet</h2>
      <p class="muted">A Hedera testnet wallet that lives in this browser. You get free test HBAR to buy and sell research — nothing to install, no real money.</p>
      <button class="btn btn-gold" data-create>Create a new wallet</button>
      ${savedWallets().length ? `<h3>Reconnect</h3>${savedWallets().map((w) => `<div class="mine"><span class="mono">${esc(w.address)}</span>
        <span class="rep-actions"><button class="btn btn-sm btn-gold" data-reconnect="${esc(w.address)}">Connect</button><button class="btn btn-sm btn-danger" data-remove="${esc(w.address)}">Remove</button></span></div>`).join("")}` : ""}
      <details class="small"><summary>I already have a key</summary>
        <form id="import-form" class="row"><input id="import-key" type="password" placeholder="0x… private key (testnet only)" autocomplete="off"><button class="btn">Import</button></form></details>
    </div>`;
    return;
  }
  // Reports whose content the host lost are left out (nothing to open).
  const a = myActivity(S.reports.filter((r) => cache[r.reportId] || isHosted(r.reportId)), me());
  const net = a.paid - a.rebates;
  el.innerHTML = `<div class="wallet-grid">
    <div class="card">
      <div class="wallet-top"><h2 id="wallet-title">My wallet</h2><button class="btn btn-sm" data-disconnect>Disconnect</button></div>
      <p class="mono addr">${esc(me())} <button class="btn btn-sm" data-copy="${esc(me())}">Copy</button></p>
      <p class="big"><b>${S.balance === null ? "…" : fmtH(S.balance)}</b> HBAR <span class="muted small">testnet</span></p>
      <div class="rep-actions">
        <button class="btn btn-sm" data-faucet>Get test HBAR</button>
        <a class="btn btn-sm" href="https://hashscan.io/testnet/account/${esc(me())}" target="_blank" rel="noopener">View on HashScan ↗</a>
      </div>
      <hr>
      <h3>Marketplace earnings</h3>
      <p class="big"><b class="gold">${hbar(S.earnings)}</b> HBAR <span class="muted small">ready to withdraw</span></p>
      <p class="muted small">Rebates from reports you bought + revenue from reports you sold. The contract holds them until you withdraw.</p>
      <button class="btn btn-gold" data-withdraw ${S.earnings > 0n ? "" : "disabled"}>Withdraw to my wallet</button>
      <hr>
      <details class="small"><summary>Key &amp; safety</summary>
        <p class="muted">Your key is stored only in this browser. Testnet only — never put real funds here.</p>
        <div class="rep-actions"><button class="btn btn-sm" data-reveal>Show private key</button><button class="btn btn-sm btn-danger" data-forget>Delete this wallet from this browser</button></div>
        <p id="key-out" class="mono small key-out"></p></details>
    </div>
    <div class="card">
      <h3>Research I bought</h3>
      ${a.bought.length ? `<p class="small">Paid <b>${hbar(a.paid)}</b> · got back <b class="green">${hbar(a.rebates)}</b> · net <b>${hbar(net)} HBAR</b></p>
      <table class="mini"><thead><tr><th>Report</th><th class="num">Paid</th><th class="num">Back</th><th></th></tr></thead><tbody>
      ${a.bought.slice().reverse().map((b) => `<tr><td><b>${esc(b.report.symbol ?? "?")}</b> #${esc(b.report.reportId)} <span class="muted small">buyer #${b.number}</span></td>
        <td class="num">${hbar(b.paid)}</td><td class="num green">${hbar(b.rebates)}</td>
        <td><button class="btn btn-sm" data-open="${esc(b.report.token ?? b.report.symbol)}">Open</button></td></tr>`).join("")}</tbody></table>`
      : `<p class="muted small">Nothing yet. Find a token in the <a href="#market">Market</a> and buy its report — you get paid back as others buy after you.</p>`}
      <h3>Research I sell</h3>
      ${a.sold.length ? `<p class="small">Earned <b class="gold">${hbar(a.sales)} HBAR</b> from ${a.sold.reduce((s, r) => s + r.buyers.length, 0)} sales</p>
      ${a.sold.slice().reverse().map((r) => `<div class="mine"><div><b>${esc(r.symbol ?? "?")}</b> #${esc(r.reportId)}</div><div class="small">${r.buyers.length} buyers · <b class="gold">${hbar(r.researcherRevenue)}</b></div></div>`).join("")}`
      : `<p class="muted small">You haven't sold any research. <a href="#sell">Sell your first report →</a></p>`}
    </div></div>`;
}

async function withdraw(btn) {
  try {
    btn.disabled = true;
    const amount = S.earnings;
    await send("Withdrawing", (m) => m.withdraw({ gasLimit: 200_000 }));
    toast(`Withdrew <b>${hbar(amount)} HBAR</b> to your wallet.`, "ok");
    refreshBalance();
  } catch (e) { toast(`Couldn't withdraw: ${esc(errText(e))}`, "bad"); btn.disabled = false; }
}

// ------------------------------------------------------------------ one click handler for everything
document.addEventListener("click", (ev) => {
  const t = ev.target.closest("[data-buy],[data-open],[data-request],[data-unlock],[data-sell],[data-create],[data-faucet],[data-withdraw],[data-copy],[data-reveal],[data-forget],[data-close],[data-cancel],[data-disconnect],[data-reconnect],[data-remove],#wallet-chip");
  if (!t) return;
  const d = t.dataset;
  if (d.buy) { ev.stopPropagation(); return chooseReport(d.buy); }
  if ("cancel" in d) { S.choose = null; return renderDetail(); }
  if (d.request) { ev.stopPropagation(); return requestReport(d.request, t); }
  if (d.unlock) return showReport(d.unlock, t);
  if (d.sell) { $("detail").close(); $("sell-token").value = d.sell; return; }
  if (d.open) { if (t.tagName === "TR" && ev.target.closest("button,a")) return; return openDetail(d.open); }
  if ("create" in d) return createWallet();
  if ("faucet" in d) return faucet();
  if ("withdraw" in d) return withdraw(t);
  if (d.copy) { navigator.clipboard?.writeText(d.copy); return toast("Address copied"); }
  if ("reveal" in d) { $("key-out").textContent = S.wallet.privateKey; return; }
  if ("disconnect" in d) return disconnect();
  if (d.reconnect) { const w = savedWallets().find((x) => x.address === d.reconnect); return w && useWallet(w.key); }
  if (d.remove) {
    if (!confirm("Remove this wallet from this browser? Without its private key it can't be recovered.")) return;
    setSaved(savedWallets().filter((x) => x.address !== d.remove));
    try { localStorage.removeItem(`${REPORT_CACHE}:${d.remove.toLowerCase()}`); } catch { /* */ }
    return renderWallet();
  }
  if ("forget" in d) {
    if (!confirm("Delete this wallet from this browser? Copy the private key first if it holds anything — this can't be undone.")) return;
    try { localStorage.removeItem(cacheKey()); } catch { /* */ }
    return useWallet(null);
  }
  if ("close" in d) { S.choose = null; return $("detail").close(); }
  if (t.id === "wallet-chip") { location.hash = "#wallet"; if (!me() && !savedWallets().length) createWallet(); }
});
document.addEventListener("keydown", (ev) => {
  const tr = ev.target.closest?.("tr.mrow");
  if (tr && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); openDetail(tr.dataset.open); }
});
document.addEventListener("submit", (ev) => {
  if (ev.target.id !== "import-form") return;
  ev.preventDefault();
  try {
    const w = new ethers.Wallet($("import-key").value.trim());
    useWallet(w.privateKey);
  } catch { toast("That isn't a valid private key.", "bad"); }
});
$("detail").addEventListener("click", (ev) => { if (ev.target === $("detail")) $("detail").close(); }); // click outside

// ------------------------------------------------------------------ data from app.js
function renderAll() {
  renderChip();
  renderMarket();
  if (current() === "wallet") renderWallet();
  if (current() === "sell") renderSellMine();
  if ($("detail").open) { renderDetail(); updateChooseSummary(); }
}

window.addEventListener("sf:data", (ev) => {
  const { reports, hcs, ensByAddress, base } = ev.detail;
  S.reports = reports; S.hcs = hcs; S.ens = ensByAddress; S.loaded = true;
  for (const a of ensByAddress.keys()) S.verified.add(a);
  if (base && base !== S.base) { S.base = base; wakeServer(); }
  renderAll();
});

showTab();
loadWallet().then(() => { renderAll(); refreshBalance(); }).catch(() => renderAll());
setInterval(refreshBalance, 20_000);
setInterval(refreshHosted, 30_000);
refreshHosted();
renderSchedule();
