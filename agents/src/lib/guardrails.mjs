// Deterministic guardrails. These run AFTER the LLM and can veto any proposal.
// A trade executes only if the model says SWAP *and* every check passes.

const RISK_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2 };

export const DEFAULT_POLICY = {
  maxRisk: "LOW",              // highest acceptable risk level
  tradeSizeHbar: 0.5,          // size of the proposed swap — keeps price impact < 3% in the ~20 HBAR demo pools
  budgetHbar: 25,              // total the agent may spend (reports + trades)
  minLiquidityHbar: 5,         // pool must hold at least this much
  maxPriceImpactBps: 300,      // 3%
  maxSlippageBps: 100,         // 1% min-out tolerance
  maxReportAgeSec: 3600,       // report must be fresh
};

export function evaluate({ chainId, proposal, report, verification, market, policy, spentHbar, alreadyDecided }) {
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail });

  add("testnet-only", chainId === 296n, `chainId=${chainId}`);
  add("report-signature", verification.signatureValid, verification.signatureValid ? "signed by ENS-registered researcher" : "signature mismatch");
  add("report-hash-onchain", verification.hashMatches, verification.hashMatches ? "matches on-chain hash" : "content differs from on-chain hash");
  const ageSec = Math.round((Date.now() - Date.parse(report.generatedAt)) / 1000);
  add("report-fresh", ageSec <= policy.maxReportAgeSec, `${ageSec}s old (max ${policy.maxReportAgeSec}s)`);
  add("risk-acceptable", (RISK_ORDER[report.riskLevel] ?? 99) <= RISK_ORDER[policy.maxRisk], `${report.riskLevel} vs max ${policy.maxRisk}`);
  add("within-budget", spentHbar + policy.tradeSizeHbar <= policy.budgetHbar, `spent ${spentHbar} + trade ${policy.tradeSizeHbar} ≤ ${policy.budgetHbar} HBAR`);
  add("liquidity", market.liquidityHbar >= policy.minLiquidityHbar, `${market.liquidityHbar} HBAR in pool (min ${policy.minLiquidityHbar})`);
  add("price-impact", market.priceImpactBps <= policy.maxPriceImpactBps, `${market.priceImpactBps} bps (max ${policy.maxPriceImpactBps})`);
  add("no-duplicate", !alreadyDecided, alreadyDecided ? "decision already executed" : "first decision for this report");
  add("model-approves", proposal.action === "SWAP", `model proposed ${proposal.action}`);

  return { allowed: checks.every((c) => c.pass), checks };
}
