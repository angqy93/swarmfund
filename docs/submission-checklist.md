# Submission checklist — deadline 7 Dec 2026, 1:00 AM MYT

## Hedera — Smartest DeFi Agent
- [ ] AI agent decides on **and executes** at least one DeFi action on Hedera testnet (Alpha's swap — a refusal alone does not count)
- [ ] Public GitHub repo, README covers setup, architecture and **how the agent makes decisions**
- [ ] Demo video ≤ 5 min showing the agent deciding and acting
- [ ] Extra points: reacts to live data ✔ · guardrails / spending limits ✔ · decision audit trail on HCS ✔ · multiple agents ✔ · pays for its own data ✔

## ENS — Best Integration of AI Agents with ENSv2
- [ ] Agent names registered on **Sepolia** (or mainnet) and they **resolve**
- [ ] ENS clearly improves identity / discoverability (traders discover the researcher's endpoint, contract and signer via ENS)
- [ ] No hard-coded values in the demo
- [ ] **Link to a working live demo** (a video alone does not qualify)

## ETHGlobal general
- [ ] Max 3 partner prizes selected (Hedera + ENS, + Uniswap only if actually integrated)
- [ ] Meaningful commit history from all three members
- [ ] `AI_USAGE.md` documents how AI tools were used
- [ ] Spec/planning files in repo (`STRUCTURE.md`, `TASKS.md`, `docs/`)
- [ ] No secrets committed (`git log -p | grep -i "private"` before submitting)

## Links to paste into the submission
- Repo: https://github.com/angqy93/swarmfund
- Live demo: https://swarmfund.yuen.pro (backup: https://swarmfund-dashboard.vercel.app) · researcher: https://swarmfund.onrender.com
- Video: _(paste after upload — script in `docs/demo-script.md`)_
- Cover image: open `dashboard/cover.html` (or `<live dashboard URL>/cover.html`) at 1200×630 and screenshot it
- Project description for the form: `docs/submission.md`
- Marketplace on HashScan: https://hashscan.io/testnet/contract/0x6fB09aC2DfE3613b4c103D65937E2f33cda167DF
- Alpha's swap tx: _(pending B4 — copy from the dashboard feed's "swap transaction" link)_
- HCS topic: https://hashscan.io/testnet/topic/0.0.11755238
- ENS names: https://sepolia.app.ens.domains/researcher.swarmfund-team42.eth · alpha / beta / gamma `.swarmfund-team42.eth`
- Demo tokens & pools: 10 tokens (EXM, SAFE, ORBT, KELP, GHST, WHALE, RUGR, MINTY, DAPE, TPEPE) — see `shared/deployments/hedera-testnet.json`. EXM https://hashscan.io/testnet/contract/0x070686fdb12d00F98E87c531cc6EF57ef8479631 · SAFE https://hashscan.io/testnet/contract/0x166e2AC0FDDf464Ad379B2F520a4b84638f3d1aC
- Agent wallets: researcher https://hashscan.io/testnet/account/0x1D09fDAB90eF632a2AC9e013BD6B22F58aB1dEB4 · alpha https://hashscan.io/testnet/account/0x963ec5702713bca65A5cA50D4395d3C29B304cD9 · beta https://hashscan.io/testnet/account/0xeEECE05252378e35417E759E1f6A293aF12AA7Ee · gamma https://hashscan.io/testnet/account/0x41424B853A704f7bDBc66408f2605Cd4B0242549
