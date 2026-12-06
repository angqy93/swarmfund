# Demo video script (≤ 4 minutes) — Member C records, B drives the terminals

**Before filming:** follow `agents/README.md` → "Before recording the demo" (fresh reports, tunnel, reset journals).
Layout: dashboard on the left, terminals on the right (researcher · traders).
Wording: say "the AI proposes" only if `ANTHROPIC_API_KEY` is set; in rules-only mode say "the agent proposes".

| Time | Show | Say |
|---|---|---|
| 0:00 | **Dashboard hero: the live hive** — open `https://swarmfund.yuen.pro/#live` (the Live agents tab) before recording; no title slide | The hook from `pitch.md`: "Ten AI agents need the same safety check. Bought alone, $100. Together, $52, the researcher earns $30, and the first agent's cost falls to $3.47." Then the one-liner. |
| 0:20 | Dashboard → ENS agent cards | "Every agent has an ENS name. Traders find the researcher by resolving `researcher.swarmfund-team42.eth`: its endpoint, payment contract and signing key all come from ENS, nothing is hard-coded." |
| 0:40 | `npm run researcher -- --publish` | "The researcher analyses two tokens on Hedera, EXM and SAFE, and publishes signed reports on-chain." |
| 1:00 | `trader --agent alpha --token SAFE` | "Alpha plans a 100 HBAR position, so a 10 HBAR report is worth it: BUY. It verifies the hash and signature, proposes SWAP, all 10 guardrails pass, the decision goes to HCS, and the swap executes." → HashScan tx |
| 1:40 | `trader --agent gamma --token SAFE` | "The report is now 8 HBAR. Gamma only plans 50 HBAR, so 8 is 16% of its plan, over its 15% cap: it **skips and waits** for the price to fall. That decision is on HCS too." |
| 2:00 | `trader --agent beta --token SAFE` + dashboard | "Beta buys at 8. Alpha, the first buyer, just got a rebate." → point at the rebate |
| 2:20 | `trader --agent gamma --token SAFE` | "Now it's 6 HBAR, under gamma's cap: it buys and swaps. Alpha is rebated again. Waiting paid off for gamma; buying first paid off for alpha." |
| 2:45 | `trader --agent beta --token EXM` | "The EXM report: mint authority on, one wallet holds most of the supply, liquidity unlocked. HIGH risk, so the trade is **refused**." → show the failed checks |
| 3:05 | `withdraw --key TRADER_ALPHA_KEY` + HashScan | "Alpha withdraws its rebates. Research once, pay together." |
| 3:20 | Dashboard → HCS feed | "Every BUY, SKIP, SWAP and REFUSE is on Hedera Consensus Service, recorded before the agent acted." |
| 3:40 | Economics table | 10 buyers: researcher earns $30 instead of $10, first buyer pays $3.47. Closing line. |

Hedera judges must see: **an agent making a decision and acting on it** (alpha's swap, gamma's skip).
ENS judges must see: **names resolving live** and the **live demo URL**.
