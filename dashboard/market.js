// The real-user side of SwarmFund: a wallet in your browser, a market of token research you can buy,
// a form to sell your own, and your account. Every action is a real Hedera testnet transaction signed
// in this browser; the researcher server only hosts reports and never sees your key.
// Chain data (reports, buyers, rebates) arrives from app.js through the "sf:data" event.
import { hbar, esc, priceAt } from "./lib/model.js";
import { reportHash, deliveryMessage, draftMessage, sellerReport, marketRows, myActivity, evidenceSigner, activityFeed, rebatesByReport, newRebates } from "./lib/report.js";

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
// who(addr): a name or short address, linking to that account's seller page. seller=true adds the verified / new-seller badge.
const who = (addr, seller = false) => {
  if (isMe(addr)) return `<b class="you">you</b>`;
  return `<a class="seller-link" href="#s/${esc(addr)}" data-seller="${esc(addr)}">${whoInner(addr, seller)}</a>`;
};
const whoInner = (addr, seller = true) => {
  const name = addr && (S.ens.get(addr.toLowerCase()) ?? S.sellerNames.get(addr.toLowerCase()));
  const verified = addr && S.verified.has(addr.toLowerCase());
  const badge = !seller ? "" : verified ? ` <span class="badge-ok" title="SwarmFund researcher, identity on ENS">✓ verified</span>`
    : ` <span class="badge-ens" title="Seller with an ENS name — not a SwarmFund-verified researcher">ENS</span>`;
  return name ? `<span class="ens-name" title="${esc(addr)}">${esc(name.split(".")[0])}<span class="ens-parent">.${esc(name.split(".").slice(1).join("."))}</span></span>${badge}`
    : `<span class="mono" title="${esc(addr)}">${esc(short(addr))}</span>${seller ? ` <span class="badge-new" title="No ENS identity: anyone can create a new wallet">new seller</span>` : ""}`;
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
  const go = () => fetch(`${S.base}${path}`, {
    method,
    headers: { "content-type": "application/json", "bypass-tunnel-reminder": "1" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  let r;
  try { r = await go(); } catch (e) {
    // The free host drops connections while it restarts. Retry once where repeating is harmless (reads, drafts);
    // writes are never repeated blindly — the server also refuses duplicates.
    if (!(method === "GET" || path === "/research/draft")) throw new Error("Couldn't reach the SwarmFund server — try again in a few seconds");
    await new Promise((ok) => setTimeout(ok, 4000));
    try { r = await go(); } catch { throw new Error("Couldn't reach the SwarmFund server — try again in a few seconds"); }
  }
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
    try {
      const n = await api("/names", { timeoutMs: 30_000 });
      S.namesEnabled = n.enabled; S.ensParent = n.parent;
      for (const x of n.names ?? []) S.sellerNames.set(x.address.toLowerCase(), x.name);
    } catch { /* older server */ }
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
    toast(`Received <b>${r.amountHbar} test HBAR</b>, <a href="${txUrl(r.tx)}" target="_blank" rel="noopener">tx</a>`, "ok");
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
  renderGuide();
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
  if (S.wallet) { refreshBalance(); checkRebates(); }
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
// Deep links: #t/SAFE opens a token, #s/0x… a seller (both on the market tab).
const linked = () => { const m = location.hash.match(/^#([ts])\/(.+)$/); return m ? { kind: m[1], key: decodeURIComponent(m[2]) } : null; };
const current = () => (linked() ? "market" : TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "market");
function openLinked() {
  const l = linked();
  if (!l || !S.loaded) return;
  const key = l.kind === "s" ? `seller:${l.key}` : l.key;
  if (S.detail === key && $("detail").open) return;
  if (l.kind === "t" && !findRow(l.key)) return;
  openDetail(key, { fromLink: true });
}
function showTab() {
  const t = current();
  openLinked();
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
  $("market-count").textContent = `${list.length} tokens`;
  $("token-list").innerHTML = list.map((r) => `<option value="${esc(r.symbol)}">${esc(r.name)}</option>`).join("");
  renderSellChips(list);
  if (!S.loaded) return;
  $("market-rows").innerHTML = list.map((row) => {
    const mine = row.mine[0];
    const key = esc(row.token ?? row.symbol);
    const c = mine && cache[mine.reportId];
    const seller = row.best ? `${who(row.best.researcher, true)}${row.sellers > 1 ? `<span class="muted small"> +${row.sellers - 1} more</span>` : ""}` : `<span class="muted">no report yet</span>`;
    // One clear action per row: open what you own, buy the best report, or ask for one.
    const action = mine ? `<button class="btn btn-sm" data-open="${key}">${c ? riskBadge(c.report.riskLevel) : ""} Open report</button>`
      : row.best ? `<button class="btn btn-sm btn-gold" data-buy="${esc(row.best.reportId)}">🔒 Unlock</button>`
      : `<button class="btn btn-sm" data-request="${key}">Request report</button>`;
    const p0 = row.best ? Number(row.best.p0) : 0, now = row.best ? Number(row.best.currentPrice) : 0;
    const price = row.best
      ? `<b class="price">${hbar(row.best.currentPrice)}</b> <span class="muted small">HBAR</span>${now < p0 ? `<br><span class="small was">first buyer paid ${hbar(row.best.p0)}</span>` : `<br><span class="small muted">be the first buyer</span>`}`
      : `<span class="muted">—</span>`;
    return `<tr class="mrow" data-open="${key}" tabindex="0">
      <td><div class="tok"><span class="tok-sym">${esc(row.symbol)}</span><span class="muted">${esc(row.name)}</span>${row.tradable ? "" : `<span class="tag">research only</span>`}</div></td>
      <td>${seller}</td>
      <td class="num">${row.buyers || `<span class="muted">0</span>`}</td>
      <td class="num">${price}</td>
      <td class="act-cell">${action}</td></tr>`;
  }).join("") || `<tr><td colspan="5" class="muted">No tokens yet.</td></tr>`;
}

/** Quick picks under the Sell form, so nobody has to know a symbol by heart. */
function renderSellChips(list) {
  const el = $("sell-chips");
  if (!el || el.dataset.done) return;
  const picks = list.filter((r) => r.tradable).slice(0, 6).map((r) => r.symbol);
  if (!picks.length) return;
  el.dataset.done = "1";
  el.innerHTML = `Quick pick: ${picks.map((sym) => `<button type="button" class="link" data-pick="${esc(sym)}">${esc(sym)}</button>`).join(" · ")}`;
}

function findRow(key) {
  const k = String(key).toLowerCase();
  return rows().find((r) => String(r.token ?? "").toLowerCase() === k || r.symbol.toLowerCase() === k || r.name.toLowerCase() === k);
}

// ------------------------------------------------------------------ token detail dialog
function openDetail(key, { keepChoice = false, fromLink = false } = {}) {
  if (!keepChoice) S.choose = null;
  S.detail = key;
  if (!fromLink) {
    const k = String(key);
    const row = !k.startsWith("seller:") && findRow(k);
    history.replaceState(null, "", k.startsWith("seller:") ? `#s/${k.slice(7)}` : `#t/${encodeURIComponent(row?.symbol ?? k)}`);
  }
  renderDetail();
  if (!$("detail").open) { $("detail").showModal(); $("detail-title").focus(); }
}

function scheduleText(r) {
  const next = [0, 1, 2].map((i) => hbar(priceAt(r.p0, r.pMin, r.step, r.nextPurchase + i)));
  return `next buyers pay ${next.join(" → ")} HBAR`;
}

function renderDetail() {
  if (String(S.detail ?? "").startsWith("seller:")) return renderSeller(S.detail.slice(7));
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
        <div><b>Report #${esc(r.reportId)}</b> by ${who(r.researcher, true)} <span class="muted small">· ${esc(ago(r.at))}</span></div>
        <div>${c ? riskBadge(c.report.riskLevel) : mine ? "" : lock}</div>
      </header>
      <p class="muted small">${[
        `${r.buyers.length} buyer${r.buyers.length === 1 ? "" : "s"}`, `seller earned ${hbar(r.researcherRevenue)} HBAR`,
        r.expired ? "<b>expired</b>" : scheduleText(r),
        myBuy ? `you paid ${hbar(myBuy.paid)}, got back <b class="green">${hbar(myBuy.rebates)}</b>` : "",
      ].filter(Boolean).join(" · ")}</p>
      <div class="rep-actions">
        ${mine ? `<button class="btn btn-sm ${c ? "" : "btn-gold"}" data-unlock="${esc(r.reportId)}">${c ? "Show report" : "Download & verify"}</button>
`
          : r.expired ? "" : !isHosted(r.reportId) ? `<span class="muted small">no longer available from its host</span>`
          : `<button class="btn btn-sm btn-gold" data-buy="${esc(r.reportId)}">Buy for ${hbar(r.currentPrice)} HBAR</button>`}
        ${r.tx ? `<a class="tx" href="${txUrl(r.tx)}" target="_blank" rel="noopener">on HashScan ↗</a>` : ""}
      </div>
      ${miniChart(r)}
      <div class="rep-body" id="rep-${esc(r.reportId)}">${c ? reportView(c) : ""}</div>
    </article>`;
  }).join("");
  const buyable = reports.filter((r) => !own.has(String(r.reportId)) && !r.expired && isHosted(r.reportId) && !isMe(r.researcher))
    .sort((a, b) => (S.verified.has(String(b.researcher).toLowerCase()) - S.verified.has(String(a.researcher).toLowerCase()))
      || (isFresh(b) - isFresh(a))
      || (a.currentPrice < b.currentPrice ? -1 : a.currentPrice > b.currentPrice ? 1 : Number(b.reportId) - Number(a.reportId)));
  const pick = S.choose && buyable.find((r) => String(r.reportId) === String(S.choose)) ? String(S.choose) : null;
  const chooser = pick ? `<form id="choose" class="choose">
      <h3>Choose a report to buy</h3>
      ${buyable.map((r) => `<label class="opt"><input type="radio" name="pick" value="${esc(r.reportId)}" ${String(r.reportId) === pick ? "checked" : ""}>
        <span><b>Report #${esc(r.reportId)}</b> by ${who(r.researcher, true)}, <span class="muted">${esc(ago(r.at))}${isFresh(r) ? "" : " · older than 1 h"}</span><br>
        <span class="small muted">${r.buyers.length} buyer${r.buyers.length === 1 ? "" : "s"} so far, you'd be buyer #${r.nextPurchase}, later buyers pay ${hbar(priceAt(r.p0, r.pMin, r.step, r.nextPurchase + 1))} → ${hbar(priceAt(r.p0, r.pMin, r.step, r.nextPurchase + 2))}</span></span>
        <b class="opt-price">${hbar(r.currentPrice)} HBAR</b></label>`).join("")}
      <p class="small" id="choose-warn"></p>
      <p class="small" id="choose-sum"></p>
      <div class="rep-actions"><button type="submit" class="btn btn-gold">Confirm purchase</button><button type="button" class="btn" data-cancel>Cancel</button></div>
    </form>` : "";
  const tokenLine = row.token ? `<a class="mono small" href="https://hashscan.io/testnet/${row.tradable ? "contract" : "token"}/${esc(row.token)}" target="_blank" rel="noopener">${esc(row.token)}</a>` : "";
  $("detail-body").innerHTML = `
    <p class="small">${tokenLine}, <span class="tag ${row.tradable ? "tag-ok" : ""}">${row.tradable ? "has a SwarmFund pool: agents can trade it" : "research only"}</span></p>
    ${chooser}
    <div class="explain small">Buy early, pay least: each report gets cheaper with every buyer, and <b>40% of later sales is paid back to earlier buyers</b> (up to what they paid). The verdict is locked until you buy.</div>
    ${items || `<p class="muted">No research for sale right now — ask the researcher agent for a fresh report.</p>`}

    <div class="rep-actions">
      <button class="btn btn-sm" data-request="${esc(row.token ?? row.symbol)}">Ask the researcher agent for a fresh report</button>
      <a class="btn btn-sm" href="#sell" data-sell="${esc(row.token ?? row.symbol)}">Sell your own report</a>
    </div>`;
}

/** Small price-schedule chart: what each buyer paid (gold), what came back to them (green), what's next (outline). */
function miniChart(r) {
  const n = Math.max(6, r.buyers.length + 3);
  const W = 520, H = 92, base = H - 18, top = 14, max = Number(r.p0) / 1e8 || 1;
  const slot = W / n, bw = Math.min(30, slot * 0.6);
  const y = (v) => base - (v / max) * (base - top);
  let g = "";
  for (let i = 1; i <= n; i++) {
    const x = slot * (i - 1) + (slot - bw) / 2, b = r.buyers[i - 1];
    if (b) {
      const paid = Number(b.paid) / 1e8, net = Number(b.net) / 1e8;
      g += `<rect class="mc-net" x="${x}" y="${y(net)}" width="${bw}" height="${base - y(net)}" rx="2"/>`;
      if (paid > net) g += `<rect class="mc-reb" x="${x}" y="${y(paid)}" width="${bw}" height="${y(net) - y(paid)}" rx="2"/>`;
      g += `<text x="${x + bw / 2}" y="${y(paid) - 3}">${fmtH(net)}</text>`;
    } else {
      const p = Number(priceAt(r.p0, r.pMin, r.step, i)) / 1e8, next = i === r.buyers.length + 1;
      g += `<rect class="${next ? "mc-next" : "mc-sched"}" x="${x}" y="${y(p)}" width="${bw}" height="${base - y(p)}" rx="2"/><text x="${x + bw / 2}" y="${y(p) - 3}">${next ? "you " : ""}${fmtH(p)}</text>`;
    }
    g += `<text class="mc-x" x="${x + bw / 2}" y="${H - 4}">#${i}</text>`;
  }
  return `<svg class="minichart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Price per buyer for report ${esc(r.reportId)}">${g}</svg>
    <p class="mc-legend muted"><i class="sw sw-net"></i>net cost <i class="sw sw-reb"></i>paid back <i class="sw sw-sched"></i>upcoming price</p>`;
}

/** A seller's public record: what they listed, who bought, what they earned. */
function renderSeller(addr) {
  const a = addr.toLowerCase();
  const mine = S.reports.filter((r) => String(r.researcher).toLowerCase() === a && r.symbol);
  const buyers = mine.reduce((n, r) => n + r.buyers.length, 0);
  const revenue = mine.reduce((n, r) => n + r.researcherRevenue, 0n);
  const tokens = [...new Set(mine.map((r) => r.symbol))];
  const verified = S.verified.has(a);
  $("detail-title").innerHTML = `Seller ${whoInner(addr)}`;
  $("detail-body").innerHTML = `
    <p class="small"><a class="mono" href="https://hashscan.io/testnet/account/${esc(addr)}" target="_blank" rel="noopener">${esc(addr)}</a></p>
    <div class="stats">
      <div><b>${mine.length}</b><span>reports</span></div><div><b>${tokens.length}</b><span>tokens</span></div>
      <div><b>${buyers}</b><span>sales</span></div><div><b class="gold">${hbar(revenue)}</b><span>HBAR earned</span></div>
    </div>
    <div class="explain small">${verified
      ? "<b>Verified seller</b>: has an ENS identity. Trading agents buy from verified sellers by default."
      : "<b>New seller</b>: no ENS identity yet, so trading agents skip their reports. Every finding in their reports is still signed by the SwarmFund analyser — only the verdict and note are theirs."}</div>
    ${mine.length ? `<table class="mini"><thead><tr><th>Token</th><th>Report</th><th class="num">Buyers</th><th class="num">Earned</th><th></th></tr></thead><tbody>
      ${mine.slice().reverse().slice(0, 30).map((r) => `<tr><td><b>${esc(r.symbol)}</b></td><td>#${esc(r.reportId)} <span class="muted small">${esc(ago(r.publishedAt ?? r.at))}</span></td>
        <td class="num">${r.buyers.length}</td><td class="num gold">${hbar(r.researcherRevenue)}</td>
        <td><button class="btn btn-sm" data-open="${esc(r.token ?? r.symbol)}">Token</button></td></tr>`).join("")}</tbody></table>`
      : `<p class="muted">No labelled reports yet.</p>`}`;
}

// ------------------------------------------------------------------ guide, activity, "you got paid back"
function renderGuide() {
  let hidden = false;
  try { hidden = localStorage.getItem("sf.guide.v1") === "hidden"; } catch { /* */ }
  if (hidden) { $("guide").innerHTML = ""; return; }
  const a = myActivity(S.reports, me());
  const has = Boolean(me()), funded = has && (S.balance ?? 0) > 0, bought = a.bought.length > 0, back = a.rebates > 0n;
  const step = (n, done, title, text, action = "") => `<li class="${done ? "done" : ""}"><span class="n">${done ? "✓" : n}</span><div><b>${title}</b><p class="muted small">${text}</p>${done ? "" : action}</div></li>`;
  $("guide").innerHTML = `<section class="guide card" aria-label="Getting started">
    <ol>
      ${step(1, funded, "Get a wallet + free test HBAR", "Lives in this browser. No install, no real money.", has ? `<button class="btn btn-sm" data-faucet>Get test HBAR</button>` : `<button class="btn btn-sm btn-gold" data-create>Create wallet</button>`)}
      ${step(2, bought, "Buy a safety report", "Pick a token below. The verdict unlocks the moment you pay — checked against Hedera.")}
      ${step(3, back, back ? `Paid back <span class="green">${hbar(a.rebates)} HBAR</span>` : "Get paid back", "Every later buyer pays you a share, up to what you paid. Buy early, pay least.")}
    </ol>
    <button class="x" type="button" data-dismiss-guide aria-label="Hide the guide">×</button>
  </section>`;
}

function renderActivity() {
  const feed = activityFeed(S.reports, 3);
  const when = (t) => (t && t > 1.6e12 ? `<time>${esc(ago(t))}</time>` : ""); // skip clocks that aren't real timestamps
  $("activity").innerHTML = feed.length ? `<span class="act-live"><span class="dot"></span>Just now</span><ul>` + feed.map((i) => {
    const r = i.report, link = `<a href="#t/${encodeURIComponent(r.symbol)}" data-open="${esc(r.token ?? r.symbol)}">${esc(r.symbol)}</a>`;
    return i.kind === "buy"
      ? `<li>${who(i.buyer)} bought ${link} research for <b>${hbar(i.paid)} HBAR</b>${i.rebatePool > 0n ? ` → <b class="green">${hbar(i.rebatePool)}</b> paid back to earlier buyers` : ""} ${when(i.at)}</li>`
      : `<li>${who(r.researcher)} listed ${link} research ${when(i.at)}</li>`;
  }).join("") + "</ul>" : "";
}

/** Tell the user when later buyers paid them back since their last visit. */
function checkRebates() {
  if (!me() || !S.loaded) return;
  const key = `sf.seen.v1:${me().toLowerCase()}`;
  const now = rebatesByReport(S.reports, me());
  let before = null;
  try { before = JSON.parse(localStorage.getItem(key) || "null"); } catch { /* */ }
  if (before) {
    const gained = newRebates(before, now, S.reports);
    if (gained.length) {
      const total = gained.reduce((s, g) => s + g.gained, 0n);
      toast(`💸 You were paid back <b class="green">${hbar(total)} HBAR</b>: new buyers arrived on ${gained.map((g) => `<b>${esc(g.symbol)}</b>`).join(", ")}. Withdraw it in My wallet.`, "ok");
    }
  }
  try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v.toString()])))); } catch { /* */ }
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
    <p class="verdict">Verdict ${riskBadge(rp.riskLevel)} <span class="muted small">score ${esc(rp.riskScore ?? "—")}/100, ${esc(ago(rp.generatedAt))}</span></p>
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

const isFresh = (r) => Boolean(r.at && Date.now() - new Date(r.at).getTime() < 3600_000);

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

const buyableVerified = () => [...document.querySelectorAll('#choose input[name="pick"]')]
  .some((i) => { const x = S.reports.find((r) => String(r.reportId) === i.value); return x && S.verified.has(String(x.researcher).toLowerCase()); });

function updateChooseSummary() {
  const id = document.querySelector('#choose input[name="pick"]:checked')?.value;
  const r = id && S.reports.find((x) => String(x.reportId) === id);
  if (!r || !$("choose-sum")) return;
  const verified = S.verified.has(String(r.researcher).toLowerCase());
  const record = S.reports.filter((x) => String(x.researcher).toLowerCase() === String(r.researcher).toLowerCase());
  const sales = record.reduce((n, x) => n + x.buyers.length, 0);
  const named = S.sellerNames.get(String(r.researcher).toLowerCase());
  $("choose-warn").innerHTML = verified ? ""
    : `<span class="warn">⚠ <b>${named ? esc(named) : "New seller"}</b> — ${record.length} report${record.length === 1 ? "" : "s"}, ${sales} sale${sales === 1 ? "" : "s"} so far${named ? ", not a SwarmFund-verified researcher" : ", no ENS identity"}. The facts in their report are checked by the SwarmFund analyser, but the verdict is their own opinion.${buyableVerified() ? " A report from a verified seller is also available above." : ""}</span>`;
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
/** Well-known Hedera testnet tokens people search by name rather than by id. */
const KNOWN = { USDC: "0.0.429274" };
const resolveName = (q) => KNOWN[String(q).trim().toUpperCase()] ?? String(q).trim();
$("market-search").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const typed = $("market-q").value.trim();
  const q = resolveName(typed);
  if (!q) return;
  const row = findRow(typed) ?? findRow(q);
  if (row) { $("market-found").innerHTML = ""; return openDetail(row.token ?? row.symbol); }
  const looksLikeToken = /^0\.0\.\d+$/.test(q) || ethers.isAddress(q);
  $("market-found").innerHTML = looksLikeToken
    ? `<div class="card found">
        <p><b>${esc(typed.toUpperCase() in KNOWN ? typed.toUpperCase() : typed)}</b> has no research yet.</p>
        <p class="muted small">Ask the SwarmFund researcher agent to analyse it (admin, mint, freeze and wipe keys, fees, holder concentration, liquidity) and list a report you can buy — or research it yourself and sell your verdict.</p>
        <div class="rep-actions"><button class="btn btn-gold" data-request="${esc(q)}">Ask the researcher agent</button>
        <a class="btn" href="#sell" data-sell="${esc(typed)}">Research &amp; sell it myself</a></div></div>`
    : `<div class="card found"><p>No token matches “${esc(q)}”. Try a symbol from the list, such as SAFE or USDC.</p></div>`;
});

// ------------------------------------------------------------------ sell
function selectedVerdict() { return document.querySelector('input[name="verdict"]:checked')?.value; }

/** A verdict without reasons is worth nothing to a buyer: sellers must explain it (same rule as the server). */
const NOTE_MIN = 60;
const noteProblem = (t) => {
  const v = String(t ?? "").trim();
  if (v.length < NOTE_MIN) return `${NOTE_MIN - v.length} more characters needed — say what you checked and why`;
  if (new Set(v.toLowerCase().match(/[a-z0-9]+/g) ?? []).size < 8) return "write real reasons (at least 8 different words)";
  return null;
};

function renderSchedule() {
  const p0 = Number($("sell-p0").value), step = Number($("sell-step").value), min = Number($("sell-min").value);
  const note = noteProblem($("sell-note").value);
  $("sell-note-count").textContent = note ?? "✓ good — buyers will see this";
  $("sell-note-count").className = `small ${note ? "muted" : "green"}`;
  const ok = p0 > 0 && min > 0 && min <= p0 && step >= 0 && !note;
  const seq = ok ? [1, 2, 3, 4, 5].map((n) => fmtH(Math.max(min, p0 - step * (n - 1)))) : [];
  $("sell-schedule").textContent = ok
    ? `Buyers pay ${seq.join(" → ")} … HBAR. You get 90% of the first sale and 50% of every later one; 40% goes back to earlier buyers.`
    : note ? "Explain your verdict to publish." : "The floor must be above 0 and not above the first price.";
  $("sell-go").disabled = !ok;
}
["sell-p0", "sell-step", "sell-min", "sell-note"].forEach((id) => $(id).addEventListener("input", renderSchedule));

$("sell-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const token = resolveName($("sell-token").value);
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
      <p><b>${esc(d.symbol)}</b> <span class="muted">${esc(d.name ?? "")}</span>, analyser says ${riskBadge(d.riskLevel)} <span class="muted small">score ${esc(d.riskScore)}/100</span></p>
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
    step(1, "done", `Published as report <b>#${reportId}</b>, <a href="${txUrl(tx.hash)}" target="_blank" rel="noopener">tx</a>`);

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
       <div class="small">${r.buyers.length} buyer${r.buyers.length === 1 ? "" : "s"}, <b class="gold">${hbar(r.researcherRevenue)} HBAR</b></div></div>`).join("")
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
      ${nameSection()}
      <hr>
      <details class="small"><summary>Key &amp; safety</summary>
        <p class="muted">Your key is stored only in this browser. Testnet only — never put real funds here.</p>
        <div class="rep-actions"><button class="btn btn-sm" data-reveal>Show private key</button><button class="btn btn-sm btn-danger" data-forget>Delete this wallet from this browser</button></div>
        <p id="key-out" class="mono small key-out"></p></details>
    </div>
    <div class="card">
      <h3>Research I bought</h3>
      ${a.bought.length ? `<p class="small">Paid <b>${hbar(a.paid)}</b>, got back <b class="green">${hbar(a.rebates)}</b>, net <b>${hbar(net)} HBAR</b></p>
      <table class="mini"><thead><tr><th>Report</th><th class="num">Paid</th><th class="num">Back</th><th></th></tr></thead><tbody>
      ${a.bought.slice().reverse().map((b) => `<tr><td><b>${esc(b.report.symbol ?? "?")}</b> #${esc(b.report.reportId)} <span class="muted small">buyer #${b.number}</span></td>
        <td class="num">${hbar(b.paid)}</td><td class="num green">${hbar(b.rebates)}</td>
        <td><button class="btn btn-sm" data-open="${esc(b.report.token ?? b.report.symbol)}">Open</button></td></tr>`).join("")}</tbody></table>`
      : `<p class="muted small">Nothing yet. Find a token in the <a href="#market">Market</a> and buy its report — you get paid back as others buy after you.</p>`}
      <h3>Research I sell</h3>
      ${a.sold.length ? `<p class="small">Earned <b class="gold">${hbar(a.sales)} HBAR</b> from ${a.sold.reduce((s, r) => s + r.buyers.length, 0)} sales</p>
      ${a.sold.slice().reverse().map((r) => `<div class="mine"><div><b>${esc(r.symbol ?? "?")}</b> #${esc(r.reportId)}</div><div class="small">${r.buyers.length} buyers, <b class="gold">${hbar(r.researcherRevenue)}</b></div></div>`).join("")}`
      : `<p class="muted small">You haven't sold any research. <a href="#sell">Sell your first report</a></p>`}
    </div></div>`;
}

/** Your ENS name: buyers see it on your reports instead of a 0x address. */
function nameSection() {
  if (!S.namesEnabled) return "";
  const mine = S.sellerNames.get(me().toLowerCase());
  if (mine) {
    setTimeout(checkNameLive, 0);
    return `<h3>Your ENS name</h3>
      <p class="big ens-big">${esc(mine.split(".")[0])}<span class="ens-parent">.${esc(mine.split(".").slice(1).join("."))}</span></p>
      <p class="small"><span id="ens-live" class="muted">Checking ENS…</span> · <a href="https://sepolia.app.ens.domains/${esc(mine)}" target="_blank" rel="noopener">View on ENS ↗</a></p>`;
  }
  return `<h3>Claim your ENS name</h3>
    <p class="muted small">Free. Buyers — people and AI agents — see this name on every report you sell, so your track record follows you.</p>
    <form id="claim-form" class="row claim"><input id="claim-label" type="text" autocomplete="off" spellcheck="false" maxlength="20" placeholder="yourname">
      <span class="muted small">.${esc(S.ensParent ?? "")}</span><button class="btn btn-gold">Claim name</button></form>
    <p id="claim-msg" class="small muted"></p>`;
}

let sepolia = null;
async function checkNameLive() {
  const el = $("ens-live"), mine = me() && S.sellerNames.get(me().toLowerCase());
  if (!el || !mine) return;
  try {
    sepolia ??= new ethers.JsonRpcProvider(cfg.sepoliaRpc, 11155111, { staticNetwork: true });
    const addr = await sepolia.resolveName(mine);
    el.className = addr && isMe(addr) ? "green" : "red";
    el.textContent = addr && isMe(addr) ? "✓ resolves live to this wallet" : "not resolving yet — give Sepolia a minute";
  } catch { el.textContent = "couldn't reach Sepolia right now"; }
}

document.addEventListener("submit", async (ev) => {
  if (ev.target.id !== "claim-form") return;
  ev.preventDefault();
  const label = $("claim-label").value.trim().toLowerCase();
  const btn = ev.target.querySelector("button");
  try {
    btn.disabled = true;
    $("claim-msg").textContent = "Writing your name to ENS on Sepolia… (about 20 s)";
    const w = await needWallet();
    const ts = Math.floor(Date.now() / 1000);
    const signature = await w.signMessage(`SwarmFund name ${label} for ${w.address.toLowerCase()} at ${ts}`); // = claimMessage() on the server
    const r = await api("/names/claim", { method: "POST", body: { label, address: w.address, ts, signature }, timeoutMs: 120_000 });
    S.sellerNames.set(w.address.toLowerCase(), r.name);
    toast(`You are now <b>${esc(r.name)}</b> on ENS`, "ok");
    renderAll();
    renderWallet();
  } catch (e) {
    $("claim-msg").textContent = errText(e);
    btn.disabled = false;
  }
});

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
  const t = ev.target.closest("[data-buy],[data-open],[data-request],[data-unlock],[data-sell],[data-create],[data-faucet],[data-withdraw],[data-copy],[data-reveal],[data-forget],[data-close],[data-cancel],[data-disconnect],[data-reconnect],[data-remove],[data-share],[data-seller],[data-dismiss-guide],[data-try],[data-pick],#wallet-chip");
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
  if (d.try) { $("market-q").value = d.try; return $("market-search").requestSubmit(); }
  if (d.pick) { $("sell-token").value = d.pick; return $("sell-form").requestSubmit(); }
  if (d.seller) { ev.preventDefault(); ev.stopPropagation(); return openDetail(`seller:${d.seller}`); }
  if ("share" in d) { navigator.clipboard?.writeText(location.href); return toast("Link copied — it opens this page directly"); }
  if ("dismissGuide" in d) { try { localStorage.setItem("sf.guide.v1", "hidden"); } catch { /* */ } return renderGuide(); }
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
$("detail").addEventListener("close", () => { S.choose = null; S.detail = null; if (linked()) history.replaceState(null, "", "#market"); });

// ------------------------------------------------------------------ data from app.js
function renderAll() {
  renderChip();
  renderMarket();
  renderGuide();
  renderActivity();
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
  checkRebates();
  openLinked();
});

showTab();
loadWallet().then(() => { renderAll(); refreshBalance(); checkRebates(); }).catch(() => renderAll());
setInterval(refreshBalance, 20_000);
setInterval(refreshHosted, 30_000);
refreshHosted();
renderSchedule();
