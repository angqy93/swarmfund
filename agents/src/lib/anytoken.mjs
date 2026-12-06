// Research ANY Hedera token, not only the demo tokens:
//   • a native Hedera token (HTS, "0.0.12345" or its 0x00…00 long-zero address): read from the mirror node —
//     admin / supply / freeze / wipe / pause keys, custom transfer fees, supply cap, holder concentration.
//   • an ERC-20 contract on Hedera EVM: Transfer-log holder analysis (lib/research.mjs).
//   • a demo token listed in shared/deployments: full analysis including its SwarmFund pool.
// Scores are deterministic; the LLM (if configured) only writes the summary.
import { ethers } from "ethers";
import { MIRROR_URL } from "./config.mjs";
import { analyzeToken } from "./research.mjs";

const HTS_ID = /^0\.0\.(\d{1,12})$/;
const MAX_HOLDER_PAGES = 5; // 500 accounts; large tokens are sampled (and the report says so)

async function mirror(path) {
  const r = await fetch(`${MIRROR_URL}${path}`, { signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`mirror node ${r.status} for ${path}`);
  return r.json();
}

/** "0.0.123" → long-zero EVM address, and back. */
export const htsToAddress = (id) => ethers.zeroPadValue(ethers.toBeHex(BigInt(id.split(".")[2])), 20);
export function addressToHts(addr) {
  const n = BigInt(addr);
  return n < 2n ** 40n ? `0.0.${n}` : null; // long-zero addresses only
}

/**
 * Normalise what a user typed into one of:
 *   { kind: "listed", symbol, name, token, pool }  — a SwarmFund demo token with a pool
 *   { kind: "hts", id, token }                       — a native Hedera token
 *   { kind: "erc20", token }                         — any other contract address
 */
export function resolveTokenInput(input, tokens = []) {
  const s = String(input ?? "").trim();
  if (!s) throw new Error("enter a token: symbol, 0.0.x id or 0x address");
  const bySymbol = tokens.find((t) => t.symbol.toLowerCase() === s.toLowerCase());
  if (bySymbol) return { kind: "listed", ...bySymbol };
  if (HTS_ID.test(s)) return { kind: "hts", id: s, token: htsToAddress(s) };
  if (!ethers.isAddress(s)) throw new Error(`"${s.slice(0, 40)}" is not a token symbol, 0.0.x id or 0x address`);
  const addr = ethers.getAddress(s);
  const listed = tokens.find((t) => t.token.toLowerCase() === addr.toLowerCase());
  if (listed) return { kind: "listed", ...listed };
  const id = addressToHts(addr);
  return id ? { kind: "hts", id, token: addr } : { kind: "erc20", token: addr };
}

const hasKey = (k) => Boolean(k && (k.key || k._type));

/** Holder concentration from the mirror node (sampled for very large tokens). */
async function htsHolders(id, info) {
  const totalSupply = BigInt(info.total_supply || 0);
  let path = `/api/v1/tokens/${id}/balances?limit=100&account.balance=gt:0`;
  let top = { account: null, balance: 0n }, holders = 0, pages = 0;
  while (path && pages++ < MAX_HOLDER_PAGES) {
    const j = await mirror(path);
    for (const b of j?.balances ?? []) {
      holders++;
      const bal = BigInt(b.balance);
      if (bal > top.balance) top = { account: b.account, balance: bal };
    }
    path = j?.links?.next ?? null;
  }
  // Always weigh the treasury, which usually holds the most and may sit beyond the sample.
  if (info.treasury_account_id && top.account !== info.treasury_account_id) {
    const t = await mirror(`/api/v1/tokens/${id}/balances?account.id=${info.treasury_account_id}`);
    const bal = BigInt(t?.balances?.[0]?.balance ?? 0);
    if (bal > top.balance) top = { account: info.treasury_account_id, balance: bal };
  }
  const pct = totalSupply > 0n ? Number((top.balance * 10_000n) / totalSupply) / 100 : 0;
  return { holders, holdersSampled: Boolean(path), topHolder: top.account, topHolderPct: pct };
}

export function scoreHts(m) {
  const findings = [];
  let score = 0;
  const flag = (pts, text) => { score += pts; findings.push(text); };
  if (m.deleted) flag(100, "Token has been deleted.");
  if (m.paused) flag(50, "Token is currently paused: nobody can transfer it.");
  if (m.wipeKey) flag(30, "Issuer holds a wipe key: it can erase tokens from any holder's account.");
  if (m.supplyKey && m.supplyType === "INFINITE") flag(20, "Issuer can mint without limit (supply key, no supply cap).");
  else if (m.supplyKey) flag(10, `Issuer can mint up to the ${m.maxSupply} cap (supply key).`);
  if (m.freezeKey) flag(15, "Issuer holds a freeze key: it can freeze any holder's tokens.");
  if (m.pauseKey && !m.paused) flag(10, "Issuer can pause all transfers (pause key).");
  if (m.adminKey) flag(10, "Admin key is set: the issuer can change or replace the other keys.");
  if (m.customFees) flag(20, `Transfers carry custom fees (${m.customFees}).`);
  if (m.topHolderPct > 50) flag(30, `One account (${m.topHolder}) holds ${m.topHolderPct}% of supply.`);
  else if (m.topHolderPct > 25) flag(15, `Top account (${m.topHolder}) holds ${m.topHolderPct}% of supply.`);
  if (m.freezeKey || m.wipeKey || m.supplyKey || m.adminKey) {
    findings.push("Issuer controls like these are normal for regulated stablecoins — they are a risk only if you don't trust the issuer.");
  }
  if (!findings.length) findings.push("No issuer controls found: no admin, supply, freeze, wipe or pause key, no custom fees, holders spread out.");
  findings.push("No SwarmFund pool for this token: agents can research it but not trade it here.");
  const riskLevel = score >= 50 ? "HIGH" : score >= 25 ? "MEDIUM" : "LOW";
  return { riskScore: Math.min(score, 100), riskLevel, findings };
}

async function analyzeHts({ id, token }) {
  const info = await mirror(`/api/v1/tokens/${id}`);
  if (!info) throw new Error(`token ${id} not found on Hedera testnet`);
  if (info.type && info.type !== "FUNGIBLE_COMMON") throw new Error(`${id} is an NFT collection — only fungible tokens can be researched`);
  const fees = info.custom_fees ?? {};
  const feeKinds = [["fixed_fees", "fixed"], ["fractional_fees", "fractional"], ["royalty_fees", "royalty"]]
    .filter(([k]) => (fees[k] ?? []).length).map(([, label]) => label);
  const holders = await htsHolders(id, info);
  const metrics = {
    standard: "HTS",
    tokenId: id,
    symbol: info.symbol, name: info.name, token, pool: null,
    decimals: Number(info.decimals ?? 0),
    totalSupply: String(info.total_supply ?? "0"),
    supplyType: info.supply_type ?? null,
    maxSupply: String(info.max_supply ?? "0"),
    treasury: info.treasury_account_id ?? null,
    adminKey: hasKey(info.admin_key), supplyKey: hasKey(info.supply_key), freezeKey: hasKey(info.freeze_key),
    wipeKey: hasKey(info.wipe_key), pauseKey: hasKey(info.pause_key), kycKey: hasKey(info.kyc_key),
    paused: info.pause_status === "PAUSED",
    deleted: Boolean(info.deleted),
    customFees: feeKinds.join(", ") || null,
    ...holders,
    liquidityHbar: null,
    createdAt: info.created_timestamp ?? null,
  };
  return { symbol: info.symbol, name: info.name, token, pool: null, metrics, ...scoreHts(metrics) };
}

/** Analyse whatever the user typed. Returns { symbol, name, token, pool, metrics, riskLevel, riskScore, findings }. */
export async function researchToken(input, { provider, tokens, sinceTimestamp }) {
  const t = resolveTokenInput(input, tokens);
  if (t.kind === "hts") return analyzeHts(t);
  if (t.kind === "listed") {
    const a = await analyzeToken({ provider, token: t.token, pool: t.pool, sinceTimestamp });
    return { symbol: t.symbol, name: t.name ?? a.metrics.name, token: t.token, pool: t.pool, ...a, metrics: { standard: "ERC-20", ...a.metrics } };
  }
  const a = await analyzeToken({ provider, token: t.token, pool: null });
  return { symbol: a.metrics.symbol, name: a.metrics.name, token: t.token, pool: null, ...a, metrics: { standard: "ERC-20", ...a.metrics } };
}
