# SwarmFund — final production-readiness & submission audit

Date: 6 Dec 2026, about 19:00–20:00 MYT. Deadline: 7 Dec 2026, 01:00 MYT.
Scope: QA + blockchain security + ETHGlobal judging review of https://swarmfund.yuen.pro and the repo at `main`.
No features were added and the economic mechanism was not changed. Only confirmed defects were fixed.

## How this audit was done

| Method | What it covered |
|---|---|
| **Live, real browser** (the Claude desktop app's built-in browser against the production site) | page loads, network/console, every tab, wallet creation + faucet, a real report purchase, a real ENS name claim, a real seller listing, a real one-click agent run with swap, mobile viewport |
| **Live chain reads** (Hedera mirror node REST from the browser) | transaction status/amounts/logs for every tx below, the full HCS topic with signature checks |
| **Automated tests** (Hardhat local chain, Node test runner) | contract pricing/rebates/conservation, agent guardrails, server validation, browser model code: **10 + 36 + 12 = 58 tests, all passing** |
| **Code review** | secrets, key handling, duplicate prevention, error/empty states, config generation |

Everything marked **LIVE** below happened on Hedera testnet / Sepolia during this audit and has a transaction or message id.
Anything not marked LIVE was verified by tests or code review only.

## Verdict

**READY TO SUBMIT** — after the fixes below, every sponsor requirement was exercised live end to end.
Remaining issues are P2/P3 and documented.

## Issues found and fixed

| # | Sev | Component | Reproduction | Root cause | Fix | Verified |
|---|---|---|---|---|---|---|
| 1 | **P0** | Live agents → Agent identities (ENS) | Open the Live agents tab: all four ENS cards said "Lookup failed: execution reverted"; agents showed as 0x addresses | `dashboard/config.js` listed `*.swarmfund-yourteam.eth` (placeholder) since `npm run add-tokens` regenerated it from a `.env` placeholder | Restored `swarmfund-team42.eth`; config generation now takes `ENS_PARENT_NAME` from `.env.agents` (as the agents do) and ignores placeholders | **LIVE**: all 4 names resolve in the browser with endpoint `https://swarmfund.onrender.com` and marketplace `0x6fB0…67DF` read from ENS text records |
| 2 | **P1** | Dashboard report labels | Live agents tab showed "Unknown token" for reports #16/#25; would spread to newer reports as agents keep writing | Dashboard read only the newest 100 HCS messages; the topic now has 180+ (decisions, listings, vault) | Read the whole topic once, then only new messages (`sequencenumber=gt:`); feed capped at 60 | **LIVE**: 0 "Unknown token" after reload |
| 3 | **P1** | One-click agent run (server trader) | Live run: visitor bought report #47, then failed with `missing revert data … data: 0xf4325d67` | `reserveToken()` view through the public Hashio relay failed transiently; no retry on reads | Read-only calls in the trader retry transient relay errors (not real reverts); unit test added | **LIVE**: re-run completed: bought → verified → AI SWAP → 10/10 guardrails → HCS → swap SUCCESS (tx below) |
| 4 | P2 | Browser ↔ server during restarts | Claim name / Analyse right after a push → "Failed to fetch" | Render redeploys on every push to `main`; its 503 page has no CORS header | Clear message ("Couldn't reach the SwarmFund server — try again in a few seconds"); one automatic retry for reads/drafts only (writes are never repeated) | Code + live page has the new code; retry succeeded live |
| 5 | P3 | Market hero on phones | 375 px: price ladder stacked 4 tall cards | Flex wrap | Two-column grid under 600 px | Visual check |
| 6 | Audit | Contract | — | No test of global conservation | Added `contracts/test/conservation.test.cjs`: random buys/withdrawals over two reports with odd prices; after every step Σbalances = totalLiabilities = contract balance = paid in − paid out; rebates ≤ paid; double-buy / self-buy / wrong payment / empty withdraw revert | 10/10 contract tests pass |

## Live evidence (Hedera testnet unless noted)

**A human in the browser buys research** (fresh wallet `0x5edecc7f…2B58`, created and funded by the site's faucet with 30 HBAR):
- Purchase of report #50 (ORBT) for 6 HBAR as buyer #3: `0x219ce2f64b69f753e618a1ecb6475eacd1f5aa8749405e6e3247a9c6cde21511` — SUCCESS.
  Logs: researcher 3 + rebates 2.4 (1.2 to alpha `0x963e…`, 1.2 to beta `0xeEEC…`) + protocol 0.6 = **6.0** — exactly conserved.
- The browser downloaded the report and showed **✓ matches the fingerprint on Hedera** and **✓ signed by the seller** (verdict LOW).

**A human sells research**: report #60 on KELP published from the same browser wallet: `0x1793aa9dee936fdf38f89f52226652bf531d7451cd13141f92ff5790304842eb`; listing announced on HCS #184. The note rule (≥ 60 chars) and the analyser attestation were enforced.

**ENS (Sepolia)**: the browser claimed `audit5099.swarmfund-team42.eth` → tx `0x0edb5442614926766d9647630513502f1f5309a5913d27d9828bf49b1f742f2f`; the wallet page confirmed **✓ resolves live to this wallet**. An earlier user claim: `abc.swarmfund-team42.eth`, tx `0x09c0cb6157ec7f4abef6faa71bf44c45955ebbe4be4f5a4d241d790521f8b94b`.
The four agent names resolve live in the dashboard; traders read the researcher's `url`, `com.swarmfund.marketplace` and `com.swarmfund.hedera-evm` from ENS on every run (log line `ENS researcher.swarmfund-team42.eth → endpoint …`).

**An autonomous agent decides and acts** (one-click run, visitor wallet `0xF5D0…3bD4`):
- funded 14 HBAR `0xa715fe105577a5faf26726312f861b60c6dd58b1637ee2a2d420086a68d410e2` — SUCCESS
- research decision BUY (claude-sonnet-5-5) on HCS #181, report #47 bought for 4 HBAR `0x05dfdb8dd90a97cf87100fb4f24b4be82cdde1a28257abf6ebc3bd5faa3e1174` — SUCCESS
- verified hash + signature → LOW; AI proposed SWAP (0.8); 10/10 guardrails passed; decision on HCS #182 **before** acting
- swap 0.5 HBAR → SAFE on pool `0xEC5a…4Fe4`: `0x5cbebd3c76c126bd929c37006fc93fe1d087de4e167a468f1e4a6e0d81e4b97a` — SUCCESS

**Refusals and spending guardrails, from the HCS topic** `0.0.11755238` (all signatures verified against the agent wallet named in the message):
- #165 beta REFUSED EXM — `risk-acceptable` (HIGH, score 90: mint enabled, 80% whale, unlocked pool)
- #161 / #158 ORBT REFUSED — `price-impact` (3.5% and 12% vs 3% cap)
- #168 gamma REFUSED a second SAFE trade — `no-duplicate`
- #163 alpha SKIPPED TPEPE — budget would exceed 25 HBAR; #167 gamma SKIPPED KELP — 10 HBAR is 20% of its 50 HBAR plan (cap 15%)
- Executed swaps on HCS: #28, #31, #79, #123, #153, #156, #183

HCS topic totals at audit time: DECISION 15+, OUTCOME 15+, RESEARCH 14+, REPORT_PUBLISHED 59+, encrypted vault records 77, **0 invalid signatures** (UTF-8 decoded, as the dashboard does).

## Checklist (the 18 audit areas)

| # | Area | Result |
|---|---|---|
| 1 | Deployment, DNS, HTTPS | ✅ `swarmfund.yuen.pro` (Cloudflare DNS → Vercel), HTTPS, `cache-control: max-age=0, must-revalidate` on every file. Server `swarmfund.onrender.com/health` ok. |
| 2 | Pages, buttons, workflows | ✅ Market, token popup, choose & confirm, buy, open/verify, request research, search (SAFE / TPEPE / USDC), Sell (analyse → verdict → note → price → publish), My wallet (create, faucet, ENS claim, withdraw, disconnect/reconnect), Live agents (Run an agent, feed, ENS cards) |
| 3 | Mobile/desktop | ✅ no horizontal overflow at 375 px (tabs scroll horizontally by design) |
| 4 | Console / failed requests | ✅ current load: 0 failed requests; only errors seen came from the earlier stale page and from Render restarts (issue 4) |
| 5 | Pricing & rebates | ✅ tests + live tx (6 HBAR → 3 / 2.4 / 0.6) |
| 6 | Conservation | ✅ property test + live log arithmetic |
| 7 | Researcher agent | ✅ publishes, hosts, delivers only to on-chain buyers (402 otherwise), restores hosted reports from the encrypted HCS vault after restarts |
| 8 | Buyer agent | ✅ live run above |
| 9 | Hedera DeFi execution | ✅ live swap tx |
| 10 | Refusal & spending guardrails | ✅ HCS #165/#161/#168/#163/#167 |
| 11 | HCS audit records | ✅ decision written before every action (#182 before swap) |
| 12 | ENS resolution & discovery | ✅ after fix 1 |
| 13 | Keys & credentials | ✅ no keys or API keys in the repo or its history (scanned); `.env*` ignored; server keys only in Render env; browser wallet key stays in localStorage, shown only under "Key & safety", labelled testnet-only |
| 14 | Duplicate prevention | ✅ contract `AlreadyPurchased`; site checks `hasPurchased` before paying; agent `no-duplicate` guardrail (live #168); server refuses duplicate listings/names (409) |
| 15 | Errors, loading, empty states | ✅ guide, "no report for sale", sealed verdicts, clear faucet / server-asleep messages |
| 16 | Explorer links | ✅ HashScan tx/contract/account/topic URLs; all tx above resolve on the mirror node |
| 17 | README & sponsor eligibility | ✅ README explains decisions, economics, live addresses, proof tx, ENS names; `docs/submission.md` ready |
| 18 | Public demo without credentials | ✅ fresh browser profile: wallet + 30 HBAR in seconds, no install, no login |

## Outstanding items — follow-up (second pass)

| Sev | Item | Status |
|---|---|---|
| P2 | Render restarts on every push to `main` (~1–2 min of 503s) | **Mitigated in code** (clear message + safe retry, issue 4). **Remaining fix is a Render setting:** Settings → Build & Deploy → *Build Filters* → Included paths `agents/**`, `shared/**`, `package.json`, `package-lock.json` — then website/doc pushes no longer restart the server. Keep-alive workflow verified. |
| P2 | One-click visitor wallets lost on restart (stranded HBAR, run counter reset) | **Fixed and verified LIVE** (run after redeploy: bought report → AI SWAP → 10/10 guardrails → HCS #190 → swap `0x20b488f5d9b6de9fa0f1306a6eb2f02ee3a91c84d3ec2c35aaf5ad37a8faeeb3`, then *returned 2.97 unused HBAR to the demo pool*): after every run the visitor agent returns its unused HBAR to the demo pool, and the run count is persisted in the encrypted Hedera vault (address + time only — visitor private keys are never written to Hedera). |
| P2 | Public HCS decisions mention the risk level once an agent bought a report | **Kept by design:** the decision audit trail must be public and complete (it is what the Hedera track asks for); listings themselves don't reveal verdicts. |
| P3 | Reports up to 24 h old offered to humans | **Fixed:** fresh (< 1 h) verified reports are preselected; older ones are labelled "older than 1 h". |
| P3 | No reputation score for human sellers | **Out of scope** (new feature): mitigated by analyser-signed evidence, required reasoning, ENS / new-seller badges and agents buying only from verified sellers. |

## Before submitting
1. No more pushes to `main` until judging ends (Render restarts on push).
2. Open `https://swarmfund.onrender.com/health` right before recording.
3. Record the video (`docs/demo-script.md`), submit with `docs/submission.md`, tracks **Hedera** + **ENS**.
