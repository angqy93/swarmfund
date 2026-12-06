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
    metrics: {
      ...draft.metrics,
      // The analyser's own verdict + its signature over the evidence (findings, metrics, summary): proof they weren't invented.
      analyser: { riskLevel: draft.riskLevel, riskScore: draft.riskScore, at: draft.at ?? null, by: draft.attestation?.by ?? null, signature: draft.attestation?.signature ?? null },
    },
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
export function marketRows(tokens, reports, { me = null, owned = new Set(), hosted = null, verified = new Set(), nowMs = Date.now() } = {}) {
  const isVerified = (r) => verified.has(String(r.researcher).toLowerCase());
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
    // Default pick: a verified (ENS) seller first, then the cheapest, then the newest.
    // Fresh reports (< 1 h, what agents also require) before older ones.
    const fresh = (r) => (r.at ? nowMs - new Date(r.at).getTime() < 3600_000 : false);
    const best = [...live].sort((a, b) => (isVerified(b) - isVerified(a)) || (fresh(b) - fresh(a))
      || (a.currentPrice < b.currentPrice ? -1 : a.currentPrice > b.currentPrice ? 1 : Number(b.reportId) - Number(a.reportId)))[0] ?? null;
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

/** Same evidence definition as agents/src/lib/market-api.mjs (tested to match): what the analyser signed. */
export function evidenceOf({ token, symbol, name, pool, metrics, findings, riskLevel, riskScore, summary, at }) {
  const { analyser, ...m } = metrics ?? {};
  return { token: String(token).toLowerCase(), symbol, name: name ?? symbol, pool: pool ?? null, metrics: m, findings, riskLevel, riskScore, summary: summary ?? "", at };
}
/** Address that signed a seller report's analyser evidence, or null. */
export function evidenceSigner(ethers, report) {
  const a = report?.metrics?.analyser;
  if (!a?.signature) return null;
  try {
    const e = evidenceOf({ ...report, riskLevel: a.riskLevel, riskScore: a.riskScore, at: a.at });
    return ethers.verifyMessage(ethers.getBytes(ethers.keccak256(ethers.toUtf8Bytes(canonical(e)))), a.signature);
  } catch { return null; }
}

/** Newest purchases and listings across the market, for the activity line. */
export function activityFeed(reports, limit = 6) {
  const items = [];
  for (const r of reports) {
    if (!r.symbol) continue;
    for (const b of r.buyers) items.push({ kind: "buy", at: b.at, report: r, buyer: b.buyer, paid: b.paid, number: b.number, rebatePool: b.rebatePool ?? 0n });
    if (r.publishedAt || r.at) items.push({ kind: "publish", at: r.publishedAt ?? (r.at ? new Date(r.at).getTime() : null), report: r });
  }
  return items.filter((i) => i.at).sort((a, b) => b.at - a.at).slice(0, limit);
}

/** Rebates per report the user has earned so far: { reportId: tinybar } — compared across visits for "you got paid back". */
export function rebatesByReport(reports, me) {
  const out = {};
  if (!me) return out;
  const m = me.toLowerCase();
  for (const r of reports) {
    const b = r.buyers.find((x) => String(x.buyer).toLowerCase() === m);
    if (b && b.rebates > 0n) out[r.reportId] = b.rebates;
  }
  return out;
}

/** What changed since the last snapshot: [{ reportId, symbol, gained }] (gained in tinybar). */
export function newRebates(before, now, reports) {
  const out = [];
  for (const [id, v] of Object.entries(now)) {
    const prev = BigInt(before?.[id] ?? 0);
    if (v > prev) out.push({ reportId: id, symbol: reports.find((r) => String(r.reportId) === id)?.symbol ?? "?", gained: v - prev });
  }
  return out;
}
