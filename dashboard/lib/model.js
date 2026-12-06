// Pure view model: plain chain events + HCS messages in, dashboard data out.
// No network, no ethers — so it runs (and is tested) in Node as well as the browser.
// Amounts are BigInt tinybars (1 HBAR = 1e8).

/** Mirrors SwarmFundMarketplace.priceAt. */
export function priceAt(p0, pMin, step, n) {
  const discount = step * BigInt(n - 1);
  if (discount >= p0) return pMin;
  const p = p0 - discount;
  return p < pMin ? pMin : p;
}

/** Tinybar → HBAR text, up to 4 decimals, no trailing zeros. */
export const hbar = (tinybar) => String(Number((Number(tinybar) / 1e8).toFixed(4)));

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Mirror-node topic message → { sequence, at, body, signature }, or null if it isn't a SwarmFund message. */
export function decodeHcsMessage(m) {
  try {
    const bytes = Uint8Array.from(atob(m.message), (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed?.body || typeof parsed.body.type !== "string") return null;
    return {
      sequence: Number(m.sequence_number),
      at: new Date(Number(String(m.consensus_timestamp).split(".")[0]) * 1000),
      body: parsed.body,
      signature: parsed.signature ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * events: [{ name, reportId, tx, ...args }] decoded marketplace logs (any order).
 * hcsEntries: decodeHcsMessage results (nulls allowed). Risk + symbol live only in the researcher's
 * REPORT_PUBLISHED message, so they are joined from HCS by report id.
 */
export function buildReports(events, hcsEntries, nowSec) {
  const reports = new Map();
  for (const e of events.filter((e) => e.name === "ReportPublished")) {
    reports.set(String(e.reportId), {
      reportId: String(e.reportId), researcher: e.researcher, tx: e.tx, uri: e.uri ?? null, contentHash: e.contentHash ?? null, publishedAt: e.at ?? null,
      p0: e.initialPrice, pMin: e.minPrice, step: e.priceStep, expiresAt: e.expiresAt,
      symbol: null, name: null, token: null, risk: null, score: null, at: null,
      researcherRevenue: 0n, protocol: 0n, buyers: [],
    });
  }
  const rebates = new Map(); // `${reportId}:${buyer}` → tinybars
  for (const e of events) {
    const r = reports.get(String(e.reportId));
    if (!r) continue;
    if (e.name === "ReportPurchased") {
      r.buyers.push({ buyer: e.buyer, number: Number(e.purchaseNumber), paid: e.price, tx: e.tx, at: e.at ?? null, rebatePool: e.rebatePool ?? 0n });
      r.researcherRevenue += e.researcherShare; // already includes any rebate overflow
      r.protocol += e.protocolShare;
    } else if (e.name === "RebateCredited") {
      const k = `${r.reportId}:${e.buyer.toLowerCase()}`;
      rebates.set(k, (rebates.get(k) ?? 0n) + e.amount);
    }
  }
  for (const h of hcsEntries) {
    if (h?.body.type !== "REPORT_PUBLISHED") continue;
    const r = reports.get(String(h.body.reportId));
    // The topic is open to anyone: only the report's on-chain researcher may label it.
    // (app.js additionally drops entries whose signature doesn't match body.agent.)
    if (r && String(h.body.agent).toLowerCase() === String(r.researcher).toLowerCase() && (r.seq ?? -1) < h.sequence) Object.assign(r, {
      symbol: h.body.symbol ?? null, name: h.body.name ?? null, token: h.body.token ?? null,
      risk: h.body.risk ?? null, score: h.body.score ?? null, at: h.at ?? null, seq: h.sequence,
    });
  }

  return [...reports.values()]
    .sort((a, b) => Number(a.reportId) - Number(b.reportId))
    .map(({ seq, ...r }) => {
      const { expiresAt } = r;
      const { p0, pMin, step } = r; // kept on the row: the chart draws the full price schedule
      const buyers = r.buyers.sort((a, b) => a.number - b.number).map((b) => {
        const earned = rebates.get(`${r.reportId}:${b.buyer.toLowerCase()}`) ?? 0n;
        return { ...b, rebates: earned, net: b.paid - earned };
      });
      return {
        ...r, buyers,
        nextPurchase: buyers.length + 1,
        currentPrice: priceAt(p0, pMin, step, buyers.length + 1),
        expired: expiresAt !== 0n && BigInt(nowSec) >= expiresAt,
      };
    });
}

/** Totals across reports + the first buyer of the most-bought report (the "buy early, pay least" number). */
export function economics(reports) {
  const sum = (f) => reports.reduce((s, r) => s + f(r), 0n);
  const all = reports.flatMap((r) => r.buyers);
  const top = reports.reduce((best, r) => (r.buyers.length > (best?.buyers.length ?? 0) ? r : best), null);
  const first = top?.buyers[0];
  return {
    totalPaid: all.reduce((s, b) => s + b.paid, 0n),
    researcherRevenue: sum((r) => r.researcherRevenue),
    rebates: all.reduce((s, b) => s + b.rebates, 0n),
    protocol: sum((r) => r.protocol),
    purchases: all.length,
    firstBuyer: first ? {
      reportId: top.reportId, buyer: first.buyer, paid: first.paid, net: first.net,
      savedPct: Math.round(Number(((first.paid - first.net) * 10000n) / first.paid) / 100),
    } : null,
  };
}
