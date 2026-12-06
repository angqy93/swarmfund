# Demo video script (about 3:30) — everything happens in the browser, nothing to type in a terminal

**Before recording (10 min)**
1. Wake the server: open https://swarmfund.onrender.com/health and wait for `"ok":true` (up to 50 s on free hosting).
2. Open https://swarmfund.yuen.pro in a **fresh browser profile / incognito window** (so the wallet and the getting-started guide start empty). Ctrl+F5.
3. In a second normal window, buy 1–2 reports beforehand (e.g. SAFE) so the market has buyers and rebates to show.
4. Screen at 1280×720 or 1920×1080, browser zoom 100–110 %, close other tabs. Have https://hashscan.io open in a tab.

Say "the AI proposes" (Claude Sonnet is configured). Keep every sentence short; the screen does the work.

| Time | Show | Say (word for word) |
|---|---|---|
| 0:00 | Market tab, top of page | "Ten AI agents need the same safety check on a new token. Bought alone, that's $100; together, $52. The researcher earns $30, and the first buyer pays $3.47. SwarmFund is shared safety research for AI agents." |
| 0:20 | Token table, point at 🔒 and the price | "Each token has research for sale. The verdict is locked until you pay, and the price you see is what the *next* buyer pays. Every new buyer pays less, and earlier buyers are paid back automatically." |
| 0:35 | Click **Create wallet** (guide step 1 ticks, balance appears) | "No install: a Hedera testnet wallet is created in my browser and funded with free test HBAR." |
| 0:45 | Click **Buy** on SAFE → choose panel | "When I buy, I choose which report — this one is from our researcher agent, verified by its ENS name. I see what I pay now, and how much I can get back as later buyers arrive." |
| 1:00 | **Confirm purchase** → report opens | "Paid on-chain. The report unlocks and my browser checks it: the fingerprint matches the one on Hedera, it's signed by the seller, and its findings are signed by the analyser — no one can swap the content after I paid." |
| 1:20 | Scroll the chart in the popup | "This is the deal: the first buyer paid 10, the next 8, then 6 — and 40 % of every later sale flows back to the earlier buyers. Buy early, pay least." |
| 1:35 | Search box: paste `0.0.429274` → **Ask the researcher agent** | "Any Hedera token works. I paste testnet USDC; the researcher agent checks its issuer controls — mint, freeze, wipe keys, fees, holders — and lists a report anyone can buy." |
| 2:00 | **Sell research** tab: KELP → Analyse → choose verdict, note, price → **Sign & publish** | "Anyone can sell too. The analyser gathers the on-chain facts and signs them; I add my verdict and note, set my price, and publish. I earn on every sale — from people and from agents." |
| 2:20 | **My wallet** → Claim your ENS name → type a name → **Claim name** | "And every seller gets an ENS name in one click. Buyers — people and agents — see this name, not a hex address, and it resolves live on ENS." |
| 2:30 | **Live agents** tab → **Run an agent** (SAFE, 100 HBAR plan) | "Now an AI agent does the same, on its own. It finds the researcher through its ENS name, decides whether the report is worth its price, buys it, verifies it — the AI proposes a trade, ten deterministic guardrails can veto it, and the decision is written to Hedera Consensus Service *before* it acts." |
| 3:00 | Point at the result + HCS feed + HashScan swap tx | "Swap executed on Hedera — and the earlier buyers just got paid back. Every decision, BUY, SKIP, SWAP or REFUSE, is on the public log." |
| 3:15 | **My wallet** → paid back + Withdraw | "And here's what I got back from the buyers who came after me. Research once. Pay together." Then show the economics: the researcher earns $30 instead of $10, and the first buyer pays $3.47 instead of $10. |

**Must be visible somewhere in the video**
- Hedera: an agent deciding *and* acting (the swap tx), the HCS audit feed, a contract-enforced payment + rebate.
- ENS: names resolving live (`researcher.swarmfund-team42.eth` on the report and the Live agents tab), and the live URL.

**If something misbehaves while recording**
- "Server not found" / slow faucet: the server was asleep — wait 30 s and press **Get test HBAR** again.
- Run an agent says "cooling down": wait the shown seconds (one run per minute).
- A report won't open after paying: press **Download & verify** again — you are never charged twice.
