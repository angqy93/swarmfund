# SwarmFund — Team Task Tracker

**Deadline: 7 Dec 2026, 1:00 AM MYT** (ETHGlobal Agentic Markets)
**Rule: if something isn't working by 9 PM, cut it.**

Start here: read `STRUCTURE.md`, then the `README.md` inside your own folder.

How to use this file:
- Put your name in the Owner column. Change status: `⬜ todo` → `🔄 doing` → `✅ done` (or `❌ cut`).
- Pull before you edit, commit small: `git pull --rebase && git commit -am "tasks: A3 done" && git push`.
- Blocked? Write it under **Blockers** at the bottom so others see it.

| Member | Area | Name |
|---|---|---|
| A | Blockchain & Hedera (contracts, deploy, HCS) | _________ |
| B | Agents & ENS (agents, LLM, ENS records) | _________ |
| C | Dashboard, demo & submission | _________ |

---

## 🔴 Critical path (in this order)
1. A1–A4: contracts on Hedera testnet + agent wallets + HCS topic
2. B1–B3: ENS names resolving, researcher publishes reports
3. B4: **one real autonomous swap** + one refusal (this is what qualifies us for Hedera)
4. C1–C3: live dashboard URL (this is what qualifies us for ENS)
5. C4–C7: video + submission

---

## Member A — Blockchain & Hedera
| # | Task | Status | Target (MYT) | Notes |
|---|---|---|---|---|
| A0 | Get Hedera testnet account (portal.hedera.com, **ECDSA** key) + put ID/key in `.env` | ✅ | 10:00 | Testnet account funded (1000 HBAR) |
| A1 | From repo root: `npm install`, `npm run compile`, `npm test` (8 contract + 13 agent tests pass) | ✅ | 10:15 | 8 contract + 13 agent tests passing |
| A2 | ✅ script written & tested locally → **run `npm run deploy`**. It: deploy marketplace, EXM (mint kept, holder-concentrated, **unlocked** pool), SAFE (mint renounced, distributed holders, **locked** pool), add ~20 HBAR liquidity per pool, write `shared/deployments/hedera-testnet.json` + `dashboard/config.js` | ✅ | 11:30 | Marketplace `0x6fB09aC2DfE3613b4c103D65937E2f33cda167DF` |
| A3 | ✅ script written & tested locally → **run `npm run setup:agents`**. It will: generate researcher + alpha/beta/gamma wallets, fund each (~40 HBAR) from operator → `.env.agents` | ✅ | 12:00 | 4 agent wallets funded; `.env.agents` → send to B privately |
| A4 | ✅ script written → **run `npm run setup:hcs`**: creates the HCS topic → `shared/deployments` | ✅ | 12:15 | HCS topic `0.0.11755238` |
| A5 | Verify everything on HashScan; paste contract links into README | ✅ | 12:30 | Links in README → "Live on Hedera testnet" |
| A6 | Help B run the full flow on testnet; fix gas/units issues | ⬜ | 13:00–17:00 | |
| A7 | (Optional) SaucerSwap swap if a testnet pool has real liquidity | ⬜ | only if ahead | Don't start after 18:00 |

## Member B — Agents & ENS
| # | Task | Status | Target (MYT) | Notes |
|---|---|---|---|---|
| B0 | Get Sepolia ETH (faucet) + register a `.eth` name on Sepolia at app.ens.domains | ✅ | 10:30 | `swarmfund-team42.eth` (ENSv2, Sepolia) |
| B0b | Get an LLM API key (`ANTHROPIC_API_KEY`) | ❌ cut for now | 10:30 | Running `AI_MODE=rules` (labelled rules-only). Add a key later for LLM reasoning in the demo |
| B1 | `npm run setup:ens` — agent subnames + records on Sepolia (ENSv2) | ✅ | 13:00 | `researcher.` `alpha.` `beta.` `gamma.swarmfund-team42.eth` all resolve. Re-run after B3 to update `url` |
| B2 | Run researcher: `npm run researcher -- --publish` | ✅ | 14:00 | Report #1 EXM = HIGH, #2 SAFE = LOW ([tx](https://hashscan.io/testnet/transaction/0x09ec1f472763ea434e3c2d620508b17affdd76b0d0b39290969c7b6e6a5e34d7)). HCS #1–2 |
| B3 | Expose researcher publicly + put URL in ENS `url` | ✅ | 14:30 | `https://swarmfund-team42.loca.lt` (localtunnel `--subdomain swarmfund-team42`, same URL on restart). Free tunnel is slow and answers 408/502 to cold requests — traders retry those automatically |
| B4 | Run traders | ✅ | 16:00 | alpha SAFE → **SWAP** ([tx](https://hashscan.io/testnet/transaction/0xfd260673005a10ab2302a63e6944f1113ea8ff39e3e0ce579e503fe3e72fc402)); beta EXM → **REFUSE** (HIGH risk); gamma SAFE → paid 8 HBAR (not 10) + SWAP ([tx](https://hashscan.io/testnet/transaction/0x7d4de0c4f5dcbd3770a74cab3237a0c3276500d293e15eb20c908ea833a0eb21)). HCS #3–10. Trade size 0.5 HBAR (2 HBAR hit the 3% price-impact guardrail in the 20 HBAR pools — see HCS #3) |
| B5 | Rebate withdrawal: `npm run withdraw -- --key TRADER_ALPHA_KEY` | ✅ | 16:15 | Alpha withdrew 3.2 HBAR rebate ([tx](https://hashscan.io/testnet/transaction/0xae1ca10458854dd9b8a8a9ceffb6769034ed0d784693c15891d0a9a140a17b74)) |
| B6 | Unit tests for guardrails + risk scoring | ✅ | — | `agents/test/guardrails.test.mjs`, 13 passing |
| B7 | Smart buyer: AI decides if a report is worth its price (≤15% of planned position), logged to HCS as RESEARCH before paying | ✅ | 14:00 | Live: gamma skipped EXM at 8 HBAR (HCS #11). Spec: `docs/superpowers/specs/2026-12-06-smart-buyer-design.md` |

## Member C — Dashboard, demo & submission
| # | Task | Status | Target (MYT) | Notes |
|---|---|---|---|---|
| C1 | Build `dashboard/` (skeleton + instructions already in `app.js`): economics cards, report table (buyers, price paid, rebates, net cost), live agent feed from HCS mirror node, ENS profile cards | ✅ | 15:00 | Start with mock layout, plug in `config.js` when A2 is done |
| C2 | Read data live: marketplace events (Hashio RPC), HCS messages (mirror node `/api/v1/topics/{id}/messages`), ENS (Sepolia RPC) | ✅ | 17:00 | Must be **real data**, no hard-coded results |
| C3 | Deploy dashboard publicly (Vercel / Netlify / GitHub Pages) → **live demo URL** | ⬜ | 18:00 | Required by ENS track |
| C4 | Finish `README.md`: problem, solution, economics table, architecture, sponsor integrations with file/line links, HashScan links, setup | ⬜ | 20:00 | |
| C5 | Complete `AI_USAGE.md` (template exists) | ⬜ | 20:30 | ETHGlobal requirement |
| C6 | Record demo video (≤4 min) following `docs/demo-script.md`: problem → 3 agents buy → prices fall + rebates → SAFE swap executes → EXM refused → HCS log → ENS profile | ⬜ | 22:30 | Hedera needs: agent making a decision and acting on it. **First follow `agents/README.md` → "Before recording the demo"** (reports go stale after 1 hour) |
| C7 | Go through `docs/submission-checklist.md`, then submit on ETHGlobal: select **Hedera (Smartest DeFi Agent)** + **ENS** (+ Uniswap only if built) | ⬜ | 00:00 | 1 hour buffer before deadline |

---

## ✅ Already done
- A: contracts live on Hedera testnet, 4 funded agent wallets, HCS topic `0.0.11755238`, HashScan links in README
- B: ENS names on Sepolia (`*.swarmfund-team42.eth`), researcher live via tunnel, real SWAP + REFUSE + rebate on testnet, smart buyer (BUY/SKIP logged to HCS)
- Tests: 8 contract + 24 agent passing
- Docs: architecture, pitch, demo script (updated to the smart-buyer run order), submission checklist

## 🚧 Blockers
- Contract tests on Windows: Hardhat native binding missing (npm optional-deps bug) — agent tests unaffected.
- **C (dashboard, branch HJ) — please do before going public:**
  1. ✅ `dashboard/index.html`: load `ethers@6.17.0` instead of `6.13.4`. The old version can't read ENSv2 names, so the agent cards say "Not registered" (they are registered).
  2. ✅ Show agents by ENS name (alpha/beta/gamma/researcher) instead of `0x963e…`; the page already loads the ENS profiles.
  3. ✅ Plain check names: `risk-acceptable` → "Risk low enough", `price-impact` → "Moves price < 3%", etc.
  4. ✅ New HCS message type `RESEARCH` (action BUY/SKIP, price, reason): show it in the feed, e.g. "gamma skipped the EXM report at 8 HBAR: 16% of its plan".
  5. ✅ Brand: follow `docs/brand.md` (gold as the only accent, hexagons, no violet).
  6. ✅ Video script: `docs/demo-script.md` updated to the smart-buyer run order (gamma skips at 8, buys at 6).
- **Before filming (anyone):** add an `ANTHROPIC_API_KEY` to `.env` and remove `AI_MODE=rules` from `.env.agents`, otherwise every decision is labelled "rules-only" — weak for the *Smartest* DeFi Agent prize.
- **Before filming:** `.env.agents` needs `TRADER_GAMMA_EXPOSURE_HBAR=50` (gamma's skip); top up wallets with `npm run setup:agents`.
- **Judging window:** run the researcher with `--publish --republish-min 50 --demo` (see `agents/README.md`) so the dashboard's **Run an agent** button works.
- **C:** merge `HJ` into `main` once the 6 dashboard fixes above are done, then deploy → live demo URL (ENS prize requires it).
- _(write here: what's blocked, who can unblock it)_

## 📝 Decisions log
- Tracks: Hedera Smartest DeFi Agent + ENS. Uniswap optional. Bloxchain / x402 / MCP dropped.
- Swap venue: own MiniAMM pools on Hedera testnet (SaucerSwap testnet liquidity is unreliable).
- LLM proposes, deterministic guardrails decide. Decision is written to HCS **before** any trade.
