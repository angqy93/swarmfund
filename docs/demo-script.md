# Demo video script (≤ 4 minutes) — Member C records, B drives the terminals

Layout: dashboard on the left, two terminals on the right (researcher · traders).

| Time | Show | Say |
|---|---|---|
| 0:00 | Title slide | One-liner + problem (see `pitch.md`) |
| 0:20 | Dashboard → ENS agent cards | "Every agent has an ENS identity. Traders find the researcher by resolving `researcher.<name>.eth` — endpoint, payment contract and signing key all come from ENS." |
| 0:40 | Terminal: `npm run researcher -- --publish` | "The researcher analyses two tokens on Hedera — EXM and SAFE — and publishes signed reports on-chain." |
| 1:10 | Terminal: `trader --agent alpha --token SAFE` | "Alpha buys the SAFE report for 10 HBAR, verifies hash + signature, the LLM proposes SWAP, all 10 guardrails pass, the decision goes to HCS, and the swap executes." → open HashScan tx |
| 1:50 | Terminal: `trader --agent beta --token EXM` | "Beta buys the EXM report. Mint authority on, one wallet holds 90%, liquidity unlocked → HIGH risk. Trade refused." → show the failed checks |
| 2:20 | Terminal: `trader --agent gamma --token SAFE` + dashboard | "Gamma buys the same SAFE report for 8 HBAR — cheaper — and Alpha just received a rebate." Point at the rebate on the dashboard |
| 2:50 | `withdraw --key TRADER_ALPHA_KEY` + HashScan | "Alpha withdraws its rebate. Research once, pay together." |
| 3:10 | Dashboard → HCS feed | "Every decision is on Hedera Consensus Service — auditable forever." |
| 3:30 | Economics chart / table | The 10-buyer numbers, closing line |

Hedera judges must see: **the agent making a decision and acting on it** (Alpha's swap).
ENS judges must see: **names resolving live** and the live demo URL.
