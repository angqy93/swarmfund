// Pure helpers for the user-facing market (no DOM, no network) — tested in Node like model.js.

/** Canonical JSON: identical to agents/src/lib/research.mjs, so a report hashes the same in the browser. */
export function canonical(obj) {
  if (Array.isArray(obj)) return `[${obj.map(canonical).join(",")}]`;
  if (obj && typeof obj === "object") {
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(obj);
}

/** keccak256 of the canonical report (pass the ethers library in, so this file has no dependencies). */
export const reportHash = (ethers, report) => ethers.keccak256(ethers.toUtf8Bytes(canonical(report)));

/** Message a buyer signs to download a report (must match the researcher server). */
export const deliveryMessage = (id, buyer, ts) => `SwarmFund report ${id} for ${buyer.toLowerCase()} at ${ts}`;
export const draftMessage = (token, address, ts) => `SwarmFund draft ${token} for ${address.toLowerCase()} at ${ts}`;

/**
 * Build the report a website seller signs and publishes. The analyser's own verdict is kept in
 * metrics.analyser so buyers can see where the seller agreed or overruled it.
 */
export function sellerReport(draft, { seller, riskLevel, note, now = new Date() }) {
  const report = {
    version: 1,
    chain: "hedera-testnet",
    symbol: draft.symbol,
    name: draft.name ?? draft.symbol,
    token: draft.token,
    pool: draft.pool ?? null,
    riskLevel,
    riskScore: draft.riskScore,
    findings: draft.findings,
    metrics: { ...draft.metrics, analyser: { riskLevel: draft.riskLevel, riskScore: draft.riskScore } },
    summary: draft.summary ?? "",
    researcher: seller,
    researcherEns: null,
    generatedAt: now.toISOString(),
  };
  const n = String(note ?? "").trim();
  if (n) report.analystNote = n.slice(0, 800);
  return report;
}

/**
 * One row per token for the market table.
 * tokens: config tokens (have pools). reports: buildReports() rows (symbol/token from HCS labels).
 * owned: Set of report ids the user bought or sold.
 */
export function marketRows(tokens, reports, { me = null, owned = new Set(), hosted = null, nowMs = Date.now() } = {}) {
  // hosted: Set of report ids the host can still deliver (null = unknown yet). A report whose content is
  // gone can't be sold: it is never shown as the price to pay.
  const sellable = (r) => !r.expired && (!hosted || hosted.has(String(r.reportId)));
  const rows = new Map();
  const keyOf = (addr, sym) => (addr ? String(addr).toLowerCase() : `sym:${sym}`);
  for (const t of tokens) {
    rows.set(keyOf(t.token), { symbol: t.symbol, name: t.name ?? t.symbol, token: t.token, pool: t.pool ?? null, reports: [] });
  }
  for (const r of reports) {
    if (!r.symbol) continue; // unlabelled (no signed listing on HCS)
    const k = keyOf(r.token, r.symbol);
    const bySymbol = r.token ? null : [...rows.values()].find((x) => x.symbol === r.symbol) ?? null;
    const row = rows.get(k) ?? bySymbol ?? { symbol: r.symbol, name: r.name ?? r.symbol, token: r.token, pool: null, reports: [] };
    row.reports.push(r);
    rows.set(bySymbol ? keyOf(bySymbol.token) : k, row);
  }
  return [...rows.values()].map((row) => {
    const live = row.reports.filter(sellable);
    const best = [...live].sort((a, b) => (a.currentPrice < b.currentPrice ? -1 : a.currentPrice > b.currentPrice ? 1 : Number(b.reportId) - Number(a.reportId)))[0] ?? null;
    const latest = [...(hosted ? row.reports.filter((r) => hosted.has(String(r.reportId))) : row.reports)].sort((a, b) => Number(b.reportId) - Number(a.reportId))[0] ?? null;
    const sellers = new Set(row.reports.map((r) => String(r.researcher).toLowerCase()));
    const mine = row.reports.filter((r) => (owned.has(String(r.reportId)) || (me && String(r.researcher).toLowerCase() === me.toLowerCase()))
      && (!hosted || hosted.has(String(r.reportId))));
    return {
      ...row,
      best, latest,
      liveCount: live.length,
      sellers: sellers.size,
      buyers: row.reports.reduce((s, r) => s + r.buyers.length, 0),
      mine,
      tradable: Boolean(row.pool),
      lastActivity: latest ? Number(latest.reportId) : 0,
      _now: nowMs,
    };
  }).sort((a, b) => (b.liveCount > 0) - (a.liveCount > 0) || b.buyers - a.buyers || b.lastActivity - a.lastActivity || a.symbol.localeCompare(b.symbol));
}

/** The user's position across reports: what they paid, earned back, and earned as a seller. */
export function myActivity(reports, me) {
  if (!me) return { bought: [], sold: [], paid: 0n, rebates: 0n, sales: 0n };
  const m = me.toLowerCase();
  const bought = [], sold = [];
  for (const r of reports) {
    const b = r.buyers.find((x) => String(x.buyer).toLowerCase() === m);
    if (b) bought.push({ report: r, ...b });
    if (String(r.researcher).toLowerCase() === m) sold.push(r);
  }
  return {
    bought, sold,
    paid: bought.reduce((s, b) => s + b.paid, 0n),
    rebates: bought.reduce((s, b) => s + b.rebates, 0n),
    sales: sold.reduce((s, r) => s + r.researcherRevenue, 0n),
  };
}
