// Token due-diligence: reads real on-chain state and scores risk deterministically.
// The LLM (if configured) only writes the human-readable summary — it never sets the score.
import { ethers } from "ethers";
import { MIRROR_URL, loadAbi } from "./config.mjs";

const TRANSFER_TOPIC = ethers.id("Transfer(address,address,uint256)");

/** Rebuild token balances from Transfer events using the Hedera mirror node. */
export async function holderBalances(tokenAddress, sinceTimestamp) {
  const balances = new Map();
  let url = `${MIRROR_URL}/api/v1/contracts/${tokenAddress}/results/logs?order=asc&limit=100` // topic0 filter needs a closed time range on the mirror node, so filter below
    + (sinceTimestamp ? `&timestamp=gte:${sinceTimestamp}` : "");
  let pages = 0;
  while (url && pages++ < 50) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`mirror node logs ${r.status}`);
    const j = await r.json();
    for (const l of (j.logs || []).filter((l) => l.topics[0] === TRANSFER_TOPIC)) {
      const from = ethers.getAddress("0x" + l.topics[1].slice(26));
      const to = ethers.getAddress("0x" + l.topics[2].slice(26));
      const value = BigInt(l.data);
      if (from !== ethers.ZeroAddress) balances.set(from, (balances.get(from) || 0n) - value);
      balances.set(to, (balances.get(to) || 0n) + value);
    }
    url = j.links?.next ? `${MIRROR_URL}${j.links.next}` : null;
  }
  // Fail closed: partial history could understate holder concentration and make a risky token look safe.
  if (url) throw new Error(`token ${tokenAddress}: more than ${pages - 1} pages of logs — refusing to score partial history`);
  return balances;
}

export async function analyzeToken({ provider, token, pool, sinceTimestamp }) {
  const t = new ethers.Contract(token, loadAbi("TestToken"), provider);
  const p = pool ? new ethers.Contract(pool, loadAbi("MiniAMM"), provider) : null;

  const [symbol, name, totalSupply, block] = await Promise.all([t.symbol(), t.name(), t.totalSupply(), provider.getBlock("latest")]);
  // No SwarmFund pool (any ERC-20 a user pastes in): holders and mint authority are still scored.
  const [reserveNative, reserveToken, lockedUntil] = p
    ? await Promise.all([p.reserveNative(), p.reserveToken(), p.liquidityLockedUntil()])
    : [0n, 0n, 0n];
  let minter = null;
  try { minter = await t.minter(); } catch { /* token has no mint role */ }

  const balances = await holderBalances(token, sinceTimestamp);
  const poolAddr = pool ? ethers.getAddress(pool) : null;
  let top = { address: null, balance: 0n };
  let holders = 0;
  for (const [addr, bal] of balances) {
    if (bal <= 0n || addr === poolAddr) continue;
    holders++;
    if (bal > top.balance) top = { address: addr, balance: bal };
  }
  const topHolderPct = totalSupply > 0n ? Number((top.balance * 10_000n) / totalSupply) / 100 : 0;
  const now = block.timestamp;
  const liquidityLocked = Number(lockedUntil) > now + 7 * 24 * 3600;
  const liquidityHbar = Number(reserveNative) / 1e8;

  const metrics = {
    symbol, name, token, pool: pool ?? null,
    totalSupply: totalSupply.toString(),
    holders,
    topHolder: top.address,
    topHolderPct,
    mintAuthorityEnabled: minter !== null && minter !== ethers.ZeroAddress,
    liquidityHbar: pool ? liquidityHbar : null,
    liquidityTokens: pool ? ethers.formatUnits(reserveToken, 18) : null,
    liquidityLocked,
    liquidityLockedUntil: Number(lockedUntil),
    observedAtBlock: block.number,
  };
  return { metrics, ...scoreRisk(metrics) };
}

export function scoreRisk(m) {
  const findings = [];
  let score = 0;
  if (m.mintAuthorityEnabled) { score += 35; findings.push("Mint authority is enabled — supply can be inflated at any time."); }
  if (m.topHolderPct > 50) { score += 30; findings.push(`One wallet holds ${m.topHolderPct}% of supply.`); }
  else if (m.topHolderPct > 25) { score += 15; findings.push(`Top holder controls ${m.topHolderPct}% of supply.`); }
  if (m.pool === null) {
    findings.push("No SwarmFund pool for this token: agents can research it but not trade it here.");
  } else {
    if (!m.liquidityLocked) { score += 25; findings.push("Pool liquidity is not locked — the provider can withdraw it all (rug-pull risk)."); }
    if (m.liquidityHbar < 5) { score += 10; findings.push(`Thin liquidity: only ${m.liquidityHbar} HBAR in the pool.`); }
  }
  if (score === 0) findings.unshift("No critical risk indicators found (mint renounced, distributed holders" + (m.pool === null ? ")." : ", locked liquidity)."));
  const riskLevel = score >= 50 ? "HIGH" : score >= 25 ? "MEDIUM" : "LOW";
  return { riskScore: Math.min(score, 100), riskLevel, findings };
}

/** Canonical JSON so the on-chain hash is reproducible by any buyer. */
export function canonical(obj) {
  if (Array.isArray(obj)) return `[${obj.map(canonical).join(",")}]`;
  if (obj && typeof obj === "object") {
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(obj);
}

export const reportHash = (report) => ethers.keccak256(ethers.toUtf8Bytes(canonical(report)));
