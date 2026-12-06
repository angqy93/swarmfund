// Live dashboard. Reads ONLY public chain data (ENS prize rule: no hard-coded values):
//   marketplace events + HCS audit messages from the Hedera mirror node, agent profiles from Sepolia ENS.
// All money logic lives in lib/model.js (tested); this file fetches, decodes and renders.
import { buildReports, economics, decodeHcsMessage, hbar, esc, priceAt } from "./lib/model.js";

const cfg = window.SWARMFUND_CONFIG;
const { ethers } = window;
const REFRESH_MS = 10_000;
const ENS_TTL_MS = 60_000;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Event fragments copied from SwarmFundMarketplace.sol, so the dashboard folder deploys on its own.
const EVENTS = new ethers.Interface([
  "event ReportPublished(uint256 indexed reportId, address indexed researcher, bytes32 contentHash, uint256 initialPrice, uint256 minPrice, uint256 priceStep, uint64 expiresAt, string uri)",
  "event ReportPurchased(uint256 indexed reportId, address indexed buyer, uint32 purchaseNumber, uint256 price, uint256 researcherShare, uint256 rebatePool, uint256 protocolShare)",
  "event RebateCredited(uint256 indexed reportId, address indexed buyer, uint256 amount)",
  "event RebateOverflow(uint256 indexed reportId, uint256 amountToResearcher)",
]);

// The 10 checks in agents/src/lib/guardrails.mjs, in the same order.
const GUARDRAILS = ["testnet-only", "report-signature", "report-hash-onchain", "report-fresh", "risk-acceptable",
  "within-budget", "liquidity", "price-impact", "no-duplicate", "model-approves"];

// Plain labels for the projector; the code names stay in the tooltip.
const CHECK_LABEL = {
  "testnet-only": "Testnet only", "report-signature": "Signed by researcher", "report-hash-onchain": "Matches on-chain hash",
  "report-fresh": "Report is fresh", "risk-acceptable": "Risk low enough", "within-budget": "Within budget",
  "liquidity": "Enough liquidity", "price-impact": "Moves price < 3%", "no-duplicate": "Not a repeat",
  "model-approves": "AI agrees", "research-worth-it": "Worth its price",
};
// The 3 smart-buyer checks in guardrails.mjs → evaluateResearch, same order.
const RESEARCH_CHECKS = ["research-worth-it", "within-budget", "model-approves"];

const ENS_KEYS = { role: "com.swarmfund.role", hederaEvm: "com.swarmfund.hedera-evm", url: "url",
  marketplace: "com.swarmfund.marketplace", description: "description" };

// ------------------------------------------------------------------ icons (Lucide, MIT)
const ICON = {
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  cpu: '<rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
  checks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  scroll: '<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>',
  swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8M16 13H8M16 17H8"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2M20 14h2M15 13v2M9 13v2"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
};
const icon = (name, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;

// ------------------------------------------------------------------ helpers
const $ = (id) => document.getElementById(id);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const isTx = (h) => /^0x[0-9a-fA-F]{64}$/.test(String(h ?? ""));
const txLink = (h, label = "tx") => (isTx(h)
  ? `<a class="tx" href="https://hashscan.io/testnet/transaction/${esc(h)}" target="_blank" rel="noopener" aria-label="View transaction on HashScan">${label} ${icon("ext", "i i-xs")}</a>` : "");
const hbarNum = (t) => Number(t) / 1e8;
const fmt = (v) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });
const timeAgo = (d) => {
  const s = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : d.toLocaleTimeString();
};
const keyOf = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));

// address → ENS name, only when ENS itself confirms it (HCS "ens" fields are self-claimed, so not trusted).
let ensByAddress = new Map();
const who = (addr) => {
  const name = addr && ensByAddress.get(addr.toLowerCase());
  if (!name) return `<span class="mono" title="${esc(addr)}">${esc(short(addr))}</span>`;
  const dot = name.indexOf(".");
  return `<span class="ens-name" title="${esc(name)}, ${esc(addr)}">${esc(dot > 0 ? name.slice(0, dot) : name)}${dot > 0 ? `<span class="ens-parent">${esc(name.slice(dot))}</span>` : ""}</span>`;
};

/** Re-render a container only when its data changed, so animations and hover state don't reset every 10s. */
const lastKey = {};
function render(id, data, html) {
  const k = keyOf(data);
  if (lastKey[id] === k) return false;
  lastKey[id] = k;
  $(id).innerHTML = html();
  return true;
}

function countTo(el, value) {
  const from = Number(el.dataset.v ?? 0);
  el.dataset.v = value;
  if (reduceMotion || from === value) { el.textContent = fmt(value); return; }
  const t0 = performance.now();
  const tick = (t) => {
    const k = Math.min(1, (t - t0) / 900);
    el.textContent = fmt(from + (value - from) * (1 - (1 - k) ** 3));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ data
async function mirror(path) {
  const r = await fetch(`${cfg.mirrorNode}${path}`);
  if (!r.ok) throw new Error(`mirror node ${r.status}`);
  return r.json();
}

async function fetchEvents() {
  const out = [];
  let path = `/api/v1/contracts/${cfg.marketplace}/results/logs?order=asc&limit=100`;
  // shortcut: re-reads every log each refresh; fine for a demo's few hundred logs, switch to timestamp=gt: paging if it grows.
  for (let page = 0; path && page < 20; page++) {
    const j = await mirror(path);
    for (const log of j.logs ?? []) {
      let p = null;
      try { p = EVENTS.parseLog({ topics: log.topics, data: log.data }); } catch { /* not one of ours (e.g. Withdrawn) */ }
      if (!p) continue;
      const e = { name: p.name, tx: log.transaction_hash, at: log.timestamp ? Number(String(log.timestamp).split(".")[0]) * 1000 : null };
      p.fragment.inputs.forEach((inp, i) => { e[inp.name] = p.args[i]; });
      e.reportId = String(e.reportId);
      out.push(e);
    }
    path = j.links?.next ?? null;
  }
  return out;
}

// The whole topic, read once and then only what's new: report labels (REPORT_PUBLISHED) must not fall out of a
// "newest 100" window as agents keep writing decisions, or older reports lose their token name.
const hcsCache = new Map(); // sequence → decoded entry
let hcsLastSeq = 0;
async function fetchHcs() {
  let path = `/api/v1/topics/${cfg.hcsTopic}/messages?order=asc&limit=100${hcsLastSeq ? `&sequencenumber=gt:${hcsLastSeq}` : ""}`;
  for (let page = 0; path && page < 30; page++) {
    const j = await mirror(path);
    for (const m of j.messages ?? []) {
      hcsLastSeq = Math.max(hcsLastSeq, Number(m.sequence_number));
      const h = decodeHcsMessage(m);
      if (h) hcsCache.set(h.sequence, { ...h, verified: verifySig(h) });
    }
    path = j.links?.next ?? null;
  }
  return [...hcsCache.values()].sort((a, b) => b.sequence - a.sequence); // newest first, as before
}

// The topic has no submit key: anyone can post. Only trust entries signed by the wallet they name.
function verifySig(h) {
  try { return ethers.verifyMessage(JSON.stringify(h.body), h.signature).toLowerCase() === String(h.body.agent).toLowerCase(); }
  catch { return false; }
}

const sepolia = new ethers.JsonRpcProvider(cfg.sepoliaRpc, 11155111, { staticNetwork: true });
let ensCache = { at: 0, promise: null };
function fetchAgents() {
  if (!ensCache.promise || Date.now() - ensCache.at > ENS_TTL_MS) {
    ensCache = { at: Date.now(), promise: Promise.all(cfg.ensNames.map(resolveProfile)) };
    ensCache.promise.catch(() => { ensCache.at = 0; }); // retry next refresh
  }
  return ensCache.promise;
}

async function resolveProfile(name) {
  try {
    const resolver = await sepolia.getResolver(name);
    if (!resolver) return { name, missing: true };
    const keys = Object.keys(ENS_KEYS);
    const [address, ...texts] = await Promise.all([
      resolver.getAddress().catch(() => null),
      ...keys.map((k) => resolver.getText(ENS_KEYS[k]).catch(() => null)),
    ]);
    const p = { name, address };
    keys.forEach((k, i) => { p[k] = texts[i] || null; });
    return p;
  } catch (e) {
    return { name, error: e.shortMessage || e.message };
  }
}

// ------------------------------------------------------------------ views
function renderEconomics(reports) {
  const e = economics(reports);
  for (const el of document.querySelectorAll("[data-kpi]")) countTo(el, hbarNum(e[el.dataset.kpi]));
  $("kpi-purchases").textContent = `${e.purchases} purchase${e.purchases === 1 ? "" : "s"}, ${reports.length} report${reports.length === 1 ? "" : "s"}`;
  const f = e.firstBuyer;
  const line = !reports.length ? "Waiting for the researcher agent to publish…"
    : !f ? "Reports are live. Waiting for the first agent to buy…"
    : f.paid === f.net ? `First buyer paid <em>${fmt(hbarNum(f.paid))} HBAR</em>. Every new buyer now pays them back.`
    : `First buyer paid ${fmt(hbarNum(f.paid))} HBAR — net cost now <em>${fmt(hbarNum(f.net))} HBAR</em>, ${f.savedPct}% saved.`;
  render("hero-line", line, () => line);
}

// Hero hive: the most-bought report as a honeycomb. Centre = researcher, ring = buyers #1–#10,
// honey drops flow from the newest buyer back to earlier buyers (rebates) and to the researcher.
const HIVE_D = 76; // distance between neighbouring cell centres (pointy-top hex, radius 44)
const HIVE_SLOTS = [[1, 180], [1, 120], [1, 60], [1, 0], [1, -60], [1, -120], [2, 180], [2, 0], [2, -120], [2, -60]];
const hexPath = (cx, cy, r = 42) => `M${[0, 1, 2, 3, 4, 5].map((k) => {
  const a = (Math.PI / 180) * (60 * k - 90);
  return `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
}).join("L")}Z`;
// ENS name if ENS confirms it; agents launched from the "Run an agent" button have none, so they are guests.
const hiveName = (addr) => {
  const n = addr && ensByAddress.get(addr.toLowerCase());
  return n ? n.split(".")[0].slice(0, 10) : "guest";
};

// 3D hive (three.js), loaded on demand; the flat SVG stays as the backup when WebGL or the CDN is unavailable.
let hive3d = null;
let lastHiveReports = [];
const hasWebGL = (() => { try { return Boolean(document.createElement("canvas").getContext("webgl2")); } catch { return false; } })();
if (hasWebGL) {
  import("./lib/hive3d.js")
    .then((m) => { hive3d = m.createHive3D($("hive-3d"), { reduceMotion }); renderHive(lastHiveReports); })
    .catch((e) => console.warn("3D hive unavailable, using the flat hive:", e.message));
}

function renderHive(reports) {
  lastHiveReports = reports;
  const r = reports.reduce((best, x) => (!best || x.buyers.length >= best.buyers.length ? x : best), null);
  const has = Boolean(r && r.buyers.length);
  const use3d = Boolean(hive3d && has);
  $("hive-3d").hidden = !use3d;
  $("hive-flat").hidden = use3d;
  const key = [r, [...ensByAddress]];
  if (!has) {
    render("hive-flat", key, () => `<p class="hive-cap">The hive appears when the first agent buys research.</p>`);
    render("hive-cap", key, () => "");
    return;
  }
  const W = 520, cx = W / 2, cy = 152;
  const at = ([ring, deg]) => [cx + ring * HIVE_D * Math.cos((deg * Math.PI) / 180), cy - ring * HIVE_D * Math.sin((deg * Math.PI) / 180)];
  const shown = Math.min(HIVE_SLOTS.length, r.buyers.length + (r.expired ? 0 : 2)); // buyers + the next two prices
  // One description of the hive, drawn flat (SVG) or in 3D.
  const cells = [{ x: cx, y: cy, kind: "res", name: "researcher", value: `+${fmt(hbarNum(r.researcherRevenue))}`, amount: hbarNum(r.researcherRevenue) }];
  HIVE_SLOTS.slice(0, shown).forEach((slot, i) => {
    const [x, y] = at(slot), n = i + 1, b = r.buyers[i];
    if (b) cells.push({ x, y, kind: n === 1 ? "first" : "bought", name: hiveName(b.buyer), value: fmt(hbarNum(b.net)), amount: hbarNum(b.net), b });
    else {
      const price = hbarNum(priceAt(r.p0, r.pMin, r.step, n));
      cells.push({ x, y, kind: n === r.buyers.length + 1 ? "next" : "later", name: n === r.buyers.length + 1 ? "next" : "then", value: fmt(price), amount: 0 });
    }
  });
  // Honey drops: newest buyer → each earlier buyer it rebated, and → the researcher (indexes into cells).
  const last = Math.min(r.buyers.length, HIVE_SLOTS.length);
  const dropPairs = r.buyers.slice(0, last - 1).map((b, i) => (b.rebates > 0n ? [last, i + 1] : null)).filter(Boolean);
  dropPairs.push([last, 0]);

  const back = r.buyers.reduce((s, b) => s + b.rebates, 0n);
  render("hive-cap", [key, use3d], () => `<b>${esc(r.symbol ?? "Report")} report #${esc(r.reportId)}</b>: ${r.buyers.length} agent${r.buyers.length === 1 ? "" : "s"} share it, and ${hbar(back)} HBAR has gone back to earlier buyers. ${use3d ? "Column height is what each agent really paid." : "Each cell shows what that agent really paid."}`);
  $("hive").setAttribute("aria-label", `${r.symbol ?? "Report"} report #${r.reportId}: ${r.buyers.length} buyers, ${hbar(back)} HBAR paid back to earlier buyers, researcher earned ${hbar(r.researcherRevenue)} HBAR`);

  if (use3d) {
    if (lastKey.hive3d === keyOf(key)) return;
    lastKey.hive3d = keyOf(key);
    const top = Math.max(...cells.map((c) => c.amount), 1);
    hive3d.update({
      cells: cells.map((c, i) => ({
        key: c.b ? c.b.buyer : `${c.kind}-${i}`,
        x: (c.x - cx) / HIVE_D, z: (c.y - cy) / HIVE_D, kind: c.kind, name: c.name, value: c.value,
        h: c.kind === "next" || c.kind === "later" ? 0.05 : 0.2 + 1.6 * (c.amount / top),
      })),
      drops: reduceMotion ? [] : dropPairs,
    });
    return;
  }

  render("hive-flat", key, () => {
    // Shapes first, then the moving drops, then the text, so drops pass *under* the numbers.
    let shapes = "", texts = "";
    for (const c of cells) {
      const cls = { res: "cell-res", first: "cell-first", bought: "cell-bought", next: "cell-next", later: "cell-later" }[c.kind];
      const tip = c.b ? `<title>${esc(c.name)} (${esc(c.b.buyer)}): paid ${hbar(c.b.paid)}, got back ${hbar(c.b.rebates)}, net ${hbar(c.b.net)} HBAR</title>` : "";
      shapes += `<path class="cell ${cls}" d="${hexPath(c.x, c.y)}">${tip}</path>`;
      const [tn, tv] = c.kind === "res" ? ["t-res", "t-res"] : c.b ? ["t-name", "t-val"] : ["t-sched", "t-sched"];
      texts += `<text class="${tn}" x="${c.x}" y="${c.y - (c.kind === "res" ? 4 : 6)}">${esc(c.name)}</text>
        <text class="${tv}" x="${c.x}" y="${c.y + 14}">${esc(c.value)}</text>`;
    }
    let drops = "";
    if (!reduceMotion) {
      drops = dropPairs.map(([from, to], i) => {
        const f = cells[from], t = cells[to];
        const d = Math.hypot(t.x - f.x, t.y - f.y) || 1, ux = (t.x - f.x) / d, uy = (t.y - f.y) / d, k = 30;
        const path = `M${(f.x + ux * k).toFixed(1)} ${(f.y + uy * k).toFixed(1)} L${(t.x - ux * k).toFixed(1)} ${(t.y - uy * k).toFixed(1)}`;
        return `<circle class="drop" r="4"><animateMotion dur="1.8s" begin="${(i * 0.45).toFixed(2)}s" repeatCount="indefinite" path="${path}"/></circle>`;
      }).join("");
    }
    // Crop the frame to the rows actually drawn, so a young hive doesn't float in empty space.
    const ys = cells.map((c) => c.y);
    const top = Math.min(...ys) - 50, height = Math.max(...ys) + 50 - top;
    return `<svg viewBox="0 ${top.toFixed(0)} ${W} ${height.toFixed(0)}" role="img" aria-hidden="true">${shapes}${drops}${texts}</svg>`;
  });
}

function priceChart(r) {
  // Buyers so far + the next two prices; the chart keeps its natural size instead of stretching empty slots.
  const n = r.buyers.length + 2;
  const padX = 8, slot = 72, bw = 44, W = padX * 2 + slot * n, H = 210, top = 26, base = H - 26;
  const max = hbarNum(r.p0);
  const y = (v) => base - (v / max) * (base - top);
  let bars = "";
  for (let i = 1; i <= n; i++) {
    const b = r.buyers[i - 1];
    const x = padX + slot * (i - 1) + (slot - bw) / 2;
    const scheduled = hbarNum(priceAt(r.p0, r.pMin, r.step, i));
    if (b) {
      const paid = hbarNum(b.paid), net = hbarNum(b.net);
      bars += `<g class="bar" style="--d:${i * 60}ms">
        <rect class="b-net" x="${x}" y="${y(net)}" width="${bw}" height="${base - y(net)}" rx="3"/>
        ${paid > net ? `<rect class="b-reb" x="${x}" y="${y(paid)}" width="${bw}" height="${y(net) - y(paid)}" rx="3"/>` : ""}
        <text class="v v-paid" x="${x + bw / 2}" y="${y(paid) - 7}">paid ${fmt(paid)}</text>
        ${base - y(net) >= 24 ? `<text class="v v-net" x="${x + bw / 2}" y="${y(net) + 17}">${fmt(net)}</text>` : ""}</g>`;
    } else {
      const next = i === r.buyers.length + 1 && !r.expired;
      bars += `<g class="${next ? "next" : "sched"}">
        <rect x="${x}" y="${y(scheduled)}" width="${bw}" height="${base - y(scheduled)}" rx="3"/>
        <text class="v" x="${x + bw / 2}" y="${y(scheduled) - 7}">${next ? `next ${fmt(scheduled)}` : fmt(scheduled)}</text></g>`;
    }
    bars += `<text class="x" x="${x + bw / 2}" y="${H - 8}">#${i}</text>`;
  }
  const label = `Price schedule for report ${r.reportId}: ${r.buyers.map((b) => `buyer ${b.number} paid ${hbar(b.paid)}, net ${hbar(b.net)}`).join("; ") || "no buyers yet"}. Next price ${hbar(r.currentPrice)} HBAR.`;
  return `<div class="chart-scroll"><svg class="chart" viewBox="0 0 ${W} ${H}" style="width:${W}px" role="img" aria-label="${esc(label)}"><line class="axis" x1="0" x2="${W}" y1="${base}" y2="${base}"/>${bars}</svg></div>`;
}

function reportCard(r) {
  const risk = r.risk ? `<span class="risk risk-${esc(r.risk.toLowerCase())}">${esc(r.risk)} risk${r.score != null ? `, ${esc(r.score)}` : ""}</span>` : `<span class="risk">risk —</span>`;
  const status = r.expired ? `<span class="pill pill-muted">expired</span>`
    : `<span class="pill">now <b>${hbar(r.currentPrice)} HBAR</b> for buyer #${r.nextPurchase}</span>`;
  const rows = r.buyers.map((b) => `<tr>
      <td class="num">#${b.number}</td><td>${who(b.buyer)}</td>
      <td class="num">${hbar(b.paid)}</td>
      <td class="num green">${b.rebates > 0n ? `+${hbar(b.rebates)}` : "0"}</td>
      <td class="num strong">${hbar(b.net)}</td><td>${txLink(b.tx)}</td></tr>`).join("");
  return `<article class="report">
    <header class="report-head">
      <div class="report-title">${icon("file")}<h3>${esc(r.symbol ?? "Unknown token")}</h3><span class="muted">report #${esc(r.reportId)}</span>${risk}</div>
      <div class="report-meta">${status}${txLink(r.tx, "published")}</div>
    </header>
    <p class="muted small">by ${who(r.researcher)}, researcher earned <b class="gold">${hbar(r.researcherRevenue)} HBAR</b></p>
    ${priceChart(r)}
    <ul class="legend" aria-hidden="true"><li><i class="sw sw-net"></i>Net cost</li><li><i class="sw sw-reb"></i>Rebated back</li><li><i class="sw sw-sched"></i>Scheduled price</li></ul>
    ${r.buyers.length ? `<div class="table-wrap"><table>
      <thead><tr><th scope="col">#</th><th scope="col">Buyer agent</th><th scope="col" class="num">Paid</th><th scope="col" class="num">Rebates</th><th scope="col" class="num">Net cost</th><th scope="col"><span class="sr">Transaction</span></th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : `<p class="empty-inline">No buyers yet — the first agent pays ${hbar(r.currentPrice)} HBAR.</p>`}
  </article>`;
}

function renderReports(all) {
  // With many tokens and sellers, the live view shows the reports agents are actually buying.
  const bought = all.filter((r) => r.buyers.length);
  const reports = (bought.length ? bought : all).slice().sort((a, b) => Number(b.reportId) - Number(a.reportId)).slice(0, 6);
  render("reports", [reports, [...ensByAddress]], () => (reports.length ? reports.map(reportCard).join("")
    : empty("file", "No reports published yet", "The researcher agent analyses EXM and SAFE, then publishes signed reports here.")));
}

const empty = (ic, title, text) => `<div class="empty">${icon(ic, "i i-lg")}<p class="empty-t">${title}</p><p class="muted">${text}</p></div>`;

function guardrailGrid(failed = [], checks = GUARDRAILS) {
  const bad = new Set(failed);
  const nBad = checks.filter((g) => bad.has(g)).length;
  return `<ul class="guards" aria-label="${checks.length - nBad} of ${checks.length} checks passed">${checks.map((g) =>
    `<li class="${bad.has(g) ? "fail" : "pass"}" title="${g}">${icon(bad.has(g) ? "x" : "check", "i i-xs")}<span>${esc(CHECK_LABEL[g] ?? g)}</span></li>`).join("")}</ul>`;
}

// HCS keeps the agent's exact words forever; for display, hide the raw error inside an "AI unavailable" fallback.
const plainReason = (r) => String(r ?? "").replace(/^AI unavailable \(.*?\); rules-only: /s, "AI was unavailable, so the rules decided: ");

function feedItem(h, isNew) {
  const b = h.body;
  const sig = h.verified ? `<span class="sig ok" title="Signature matches the agent wallet">${icon("shield", "i i-xs")}signed</span>`
    : `<span class="sig bad" title="Signature does not match — anyone can post to this topic">unverified</span>`;
  let kind = "", title = "", body = "";
  if (b.type === "REPORT_PUBLISHED") {
    kind = "pub"; title = `${who(b.agent)} published a <b>${esc(b.symbol)}</b> report, <span class="risk risk-${esc(String(b.risk).toLowerCase())}">${esc(b.risk)}</span>`;
    body = `<p class="muted small">report #${esc(b.reportId)}, risk score ${esc(b.score)} ${txLink(b.tx)}</p>`;
  } else if (b.type === "DECISION") {
    const swap = b.action === "SWAP";
    kind = swap ? "swap" : "refuse";
    title = `${who(b.agent)} decided <span class="act act-${swap ? "swap" : "refuse"}">${esc(b.action)}</span> on <b>${esc(b.symbol)}</b>`;
    body = `<p class="reason">“${esc(plainReason(b.reason))}”</p>
      <p class="muted small">${esc(b.model)} proposed ${esc(b.proposed)}${b.conf != null ? ` (${Math.round(Number(b.conf) * 100)}% conf.)` : ""}, ${esc(b.risk)} risk, ${esc(b.size)} HBAR</p>
      ${guardrailGrid(Array.isArray(b.failed) ? b.failed : [])}`;
  } else if (b.type === "RESEARCH") {
    const buy = b.action === "BUY";
    kind = buy ? "buy" : "skip";
    title = buy
      ? `${who(b.agent)} <span class="act act-buy">bought</span> the <b>${esc(b.symbol)}</b> report for <b class="gold">${esc(b.price)} HBAR</b>`
      : `${who(b.agent)} <span class="act act-skip">skipped</span> the <b>${esc(b.symbol)}</b> report at <b>${esc(b.price)} HBAR</b> — waiting for the price to fall`;
    body = `<p class="reason">“${esc(plainReason(b.reason))}”</p>
      <p class="muted small">${esc(b.model)} proposed ${esc(b.proposed)}, report #${esc(b.reportId)}</p>
      ${guardrailGrid(Array.isArray(b.failed) ? b.failed : [], RESEARCH_CHECKS)}`;
  } else if (b.type === "OUTCOME") {
    const ok = b.status === "EXECUTED";
    kind = ok ? "swap" : "refuse";
    title = ok ? `${who(b.agent)} <span class="act act-swap">executed</span> the swap into <b>${esc(b.symbol)}</b>`
      : `${who(b.agent)} <span class="act act-refuse">refused</span> to trade <b>${esc(b.symbol)}</b>`;
    body = `<p class="muted small">${ok ? txLink(b.tx, "swap transaction") : `blocked by: ${esc((b.failed ?? []).join(", ") || "—")}`}</p>`;
  } else {
    kind = "other"; title = esc(b.type);
  }
  const ic = { pub: "file", swap: "swap", refuse: "x", buy: "cart", skip: "cart", other: "scroll" }[kind];
  return `<li class="ev ev-${kind}${isNew ? " is-new" : ""}">
    <span class="ev-icon">${icon(ic)}</span>
    <div class="ev-main"><p class="ev-title">${title}</p>${body}</div>
    <div class="ev-side"><time datetime="${h.at.toISOString()}">${timeAgo(h.at)}</time>${sig}<span class="seq">#${h.sequence}</span></div></li>`;
}

// Routine report publishing comes in bursts (one per token): fold each burst by the same agent into one
// line, so the agents' decisions are what the feed shows first.
function feedWithGroups(hcs, prev) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length === 1) out.push(feedItem(run[0], prev && !prev.has(run[0].sequence)));
    else if (run.length > 1) {
      const h = run[0];
      out.push(`<li class="ev ev-pub"><span class="ev-icon">${icon("file")}</span>
        <div class="ev-main"><p class="ev-title">${who(h.body.agent)} published ${run.length} reports on ${[...new Set(run.map((x) => x.body.symbol))].map((sym) => `<b>${esc(sym)}</b>`).join(", ")}</p></div>
        <div class="ev-side"><time datetime="${h.at.toISOString()}">${timeAgo(h.at)}</time></div></li>`);
    }
    run = [];
  };
  for (const h of hcs) {
    const groupable = h.body.type === "REPORT_PUBLISHED" && h.verified; // a forged entry must never hide inside a signed group
    if (groupable && (!run.length || run[0].body.agent === h.body.agent)) { run.push(h); continue; }
    flush();
    if (groupable) run.push(h);
    else out.push(feedItem(h, prev && !prev.has(h.sequence)));
  }
  flush();
  return out.join("");
}

let seenSeq = null; // first render shows everything without the "new" flash
function renderFeed(hcs) {
  const prev = seenSeq;
  seenSeq = new Set(hcs.map((h) => h.sequence));
  render("feed", [hcs, [...ensByAddress], Math.floor(Date.now() / 60000)], () => (hcs.length
    ? feedWithGroups(hcs, prev)
    : `<li>${empty("scroll", "No agent activity yet", "Decisions appear here the moment an agent writes them to Hedera Consensus Service.")}</li>`));
  return prev ? hcs.filter((h) => !prev.has(h.sequence)).length : 0;
}

function renderPipeline(hcs) {
  // Newest signed decision of either kind: a SKIP stops the flow at step 2, a DECISION runs it to the end.
  const last = hcs.find((h) => h.verified && (h.body.type === "DECISION" || h.body.type === "RESEARCH"));
  const skipped = last?.body.type === "RESEARCH" && last.body.action === "SKIP";
  const bought = last?.body.type === "RESEARCH" && last.body.action === "BUY";
  const refused = last?.body.type === "DECISION" && last.body.action === "REFUSE";
  const failed = new Set(last?.body.type === "DECISION" ? last.body.failed ?? [] : []);
  const steps = [
    ["search", "ENS discovery", "find researcher"],
    ["cart", "Worth it?", "BUY or SKIP the report"],
    ["shield", "Verify", "hash + signature"],
    ["cpu", "AI proposes", "SWAP or REFUSE"],
    ["checks", "10 guardrails", "can veto"],
    ["scroll", "HCS audit", "before acting"],
    ["swap", refused ? "Refuse" : "Swap", "on Hedera"],
  ];
  const state = (i) => {
    if (!last) return "";
    if (skipped) return i === 0 ? "ok" : i === 1 ? "bad" : "";
    if (bought) return i <= 2 ? "ok" : "";
    return (i === 4 && failed.size) || (i === 6 && refused) ? "bad" : "ok";
  };
  render("steps", [last?.sequence, last?.body.action], () => steps.map(([ic, t, sub], i) =>
    `<li class="step ${state(i)}" style="--i:${i}"><span class="step-icon">${icon(ic)}</span><span class="step-t">${t}</span><span class="step-s">${sub}</span></li>`).join(""));
  const actClass = { SWAP: "swap", REFUSE: "refuse", BUY: "buy", SKIP: "skip" };
  $("pipe-latest").innerHTML = last
    ? `Latest: ${who(last.body.agent)} → <span class="act act-${actClass[last.body.action] ?? "refuse"}">${esc(last.body.action)}</span> ${last.body.type === "RESEARCH" ? "report on " : ""}${esc(last.body.symbol)}, ${timeAgo(last.at)}`
    : "No decisions yet";
}

function agentCard(p) {
  if (p.missing || p.error) {
    return `<article class="agent agent-missing"><div class="agent-top">${icon("bot")}<h3>${esc(p.name)}</h3></div>
      <p class="muted small">${p.missing ? "Not registered yet on Sepolia" : `Lookup failed: ${esc(p.error)}`}</p></article>`;
  }
  const row = (k, v, link) => (v ? `<div><dt>${k}</dt><dd>${link ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v)}</a>` : `<span class="mono">${esc(v)}</span>`}</dd></div>` : "");
  const safeUrl = /^https?:\/\//.test(p.url ?? "") ? p.url : null;
  return `<article class="agent ${p.role === "researcher" ? "agent-researcher" : ""}">
    <div class="agent-top">${icon(p.role === "researcher" ? "file" : "bot")}<h3>${esc(p.name.split(".")[0])}<span class="agent-parent">.${esc(p.name.split(".").slice(1).join("."))}</span></h3><span class="role">${esc(p.role ?? "agent")}</span></div>
    ${p.description ? `<p class="muted small">${esc(p.description)}</p>` : ""}
    <dl>${row("address", p.address)}${row("hedera", p.hederaEvm)}${row("endpoint", safeUrl, true)}${row("marketplace", p.marketplace)}</dl>
    <a class="ens-link" href="https://sepolia.app.ens.domains/${esc(p.name)}" target="_blank" rel="noopener">View on ENS ${icon("ext", "i i-xs")}</a>
  </article>`;
}

function renderAgents(profiles) {
  const researcher = profiles.find((p) => p.role === "researcher" && /^https:\/\//.test(p.url ?? ""));
  // Discovered via ENS; config's researcherUrl is only a fallback while Sepolia is unreachable.
  demo.base = researcher ? researcher.url.replace(/\/+$/, "") : cfg.researcherUrl ?? null;
  ensByAddress = new Map();
  for (const p of profiles) for (const a of [p.address, p.hederaEvm]) if (a) ensByAddress.set(a.toLowerCase(), p.name);
  render("agents", profiles, () => profiles.map(agentCard).join(""));
}

// ------------------------------------------------------------------ one-click agent run
// The researcher's ENS `url` record points at its server; with `--demo` it can launch a fresh agent.
const demo = { base: null, runId: null, timer: null };
const tunnelHeaders = { "bypass-tunnel-reminder": "1" }; // skip localtunnel's browser reminder page

async function demoFetch(path, opts = {}) {
  const r = await fetch(`${demo.base}${path}`, { ...opts, headers: { ...tunnelHeaders, ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { body: j });
  return j;
}

async function refreshDemoStatus() {
  const btn = $("tryit-run"), st = $("tryit-status");
  if (demo.runId) return; // a run in progress owns the controls
  if (!demo.base) { btn.disabled = true; st.textContent = "Researcher not found on ENS yet…"; return; }
  try {
    const s = await demoFetch("/demo/status");
    btn.disabled = s.busy || s.cooldownSec > 0 || s.runsLeft <= 0;
    st.textContent = s.busy ? "Another agent is running — watch the feed"
      : s.runsLeft <= 0 ? "Demo budget used up — thanks for trying!"
      : s.cooldownSec > 0 ? `Ready again in ${s.cooldownSec}s`
      : `Ready, ${s.runsLeft} runs left`;
  } catch {
    btn.disabled = true;
    st.textContent = "One-click runs are offline right now — the feed below is still live";
  }
}

const OUTCOME = {
  SWAP: ["ok", "Bought the report and <b>swapped</b>: the AI proposed it and all 10 guardrails passed."],
  REFUSE: ["bad", "Bought the report and <b>refused to trade</b>: a guardrail or the AI said no."],
  SKIP: ["", "<b>Skipped</b> the report: too expensive for its plan. It will wait for the price to fall."],
  ERROR: ["bad", "The run hit an error — see the log."],
};

function renderRun(r) {
  $("tryit-out").hidden = false;
  const lines = r.lines.slice(-40).map((l) => {
    const cls = /✓|SWAP executed|bought report/.test(l) ? "ok" : /✗|REFUSED|error|SKIPPED/.test(l) ? "bad" : /proposed|ENS |report #/.test(l) ? "hi" : "";
    const html = esc(l).replace(/https:\/\/hashscan\.io\/testnet\/transaction\/(0x[0-9a-fA-F]{64})/g,
      (_, h) => `<a href="https://hashscan.io/testnet/transaction/${h}" target="_blank" rel="noopener">tx ${h.slice(0, 10)}…</a>`);
    return `<li class="${cls}">${html}</li>`;
  }).join("");
  $("tryit-log").innerHTML = lines;
  $("tryit-log").scrollTop = $("tryit-log").scrollHeight;
  const done = r.state === "done" || r.state === "failed";
  const [cls, text] = OUTCOME[r.outcome] ?? ["", ""];
  $("tryit-result").className = `tryit-result ${cls}`;
  $("tryit-result").innerHTML = done
    ? `<span class="mono">${esc(r.agent)}</span> (plans ${esc(r.plannedExposureHbar)} HBAR, ${esc(r.token)}): ${text || "finished."}`
    : `<span class="mono">${esc(r.agent)}</span> is ${r.state === "funding" ? "getting its wallet funded" : "deciding"}…`;
}

async function pollRun() {
  try {
    const r = await demoFetch(`/demo/runs/${demo.runId}`);
    renderRun(r);
    if (r.state === "done" || r.state === "failed") {
      demo.runId = null;
      refresh(); // pull the new purchase + HCS decisions into the page right away
      refreshDemoStatus();
      return;
    }
  } catch { /* tunnel hiccup: keep polling */ }
  demo.timer = setTimeout(pollRun, 1500);
}

$("tryit-run").addEventListener("click", async () => {
  const token = $("tryit-token").value;
  const plan = document.querySelector('input[name="plan"]:checked').value;
  $("tryit-run").disabled = true;
  $("tryit-status").textContent = "Starting…";
  try {
    const r = await demoFetch(`/demo/run?token=${token}&plan=${plan}`, { method: "POST" });
    demo.runId = r.id;
    $("tryit-status").textContent = "Running live on Hedera testnet";
    renderRun(r);
    pollRun();
  } catch (e) {
    $("tryit-status").textContent = e.message;
    setTimeout(refreshDemoStatus, 3000);
  }
});

// ------------------------------------------------------------------ loop
const fail = (id, what, e) => {
  if (!lastKey[id]) $(id).innerHTML = `<p class="error" role="alert">Couldn't load ${what}: ${esc(e.message)}. Retrying…</p>`;
};

async function refresh() {
  const evP = fetchEvents(), hcsP = fetchHcs(), agP = fetchAgents();
  await agP.then(renderAgents, (e) => { fail("agents", "ENS profiles", e); demo.base ??= cfg.researcherUrl ?? null; }); // first, so names label everything else
  refreshDemoStatus();
  const [ev, hcs] = await Promise.allSettled([evP, hcsP]);
  const msgs = hcs.status === "fulfilled" ? hcs.value : [];
  if (ev.status === "fulfilled") {
    const reports = buildReports(ev.value, msgs.filter((h) => h.verified), Math.floor(Date.now() / 1000));
    renderEconomics(reports);
    renderHive(reports);
    renderReports(reports);
    // Share one fetch with the market / sell / wallet views (market.js).
    window.dispatchEvent(new CustomEvent("sf:data", { detail: { reports, hcs: msgs, ensByAddress, base: demo.base } }));
  } else fail("reports", "marketplace events", ev.reason);
  let fresh = 0;
  if (hcs.status === "fulfilled") { fresh = renderFeed(msgs.slice(0, 60)); renderPipeline(msgs); } else fail("feed", "the HCS feed", hcs.reason);
  const ok = ev.status === "fulfilled" && hcs.status === "fulfilled";
  document.body.classList.toggle("is-stale", !ok);
  $("status").textContent = ok ? `Live, updated ${new Date().toLocaleTimeString()}${fresh ? `, ${fresh} new event${fresh > 1 ? "s" : ""}` : ""}` : "Reconnecting…";
}

$("tryit-token").innerHTML = (cfg?.tokens ?? []).map((t) => `<option value="${esc(t.symbol)}"${t.symbol === "SAFE" ? " selected" : ""}>${esc(t.symbol)}, ${esc(t.name ?? t.symbol)}</option>`).join("");

// The market tab (market.js) asks for a refresh after the user buys or publishes.
window.addEventListener("sf:refresh", () => refresh());

if (!cfg?.marketplace || /^0x0{40}$/.test(cfg.marketplace)) {
  $("status").textContent = "config.js missing — run the deploy scripts";
} else {
  $("link-contract").href = `https://hashscan.io/testnet/contract/${cfg.marketplace}`;
  $("link-topic").href = `https://hashscan.io/testnet/topic/${cfg.hcsTopic}`;
  const loop = async () => { try { await refresh(); } finally { setTimeout(loop, REFRESH_MS); } };
  loop();
}
