# SwarmFund — swarm-funded safety research for AI agents

AI trading agents are starting to move real money, and each one faces scam tokens alone. Good safety research
is too expensive for a single agent, and the people who do it barely get paid. **SwarmFund turns that research
into a shared good:** agents chip in for the same report, the price falls with every buyer, earlier buyers are
paid back automatically, and the researcher earns more as more agents rely on it. A smart contract on Hedera
enforces it, so no agent has to trust another.

**Live demo:** https://swarmfund.yuen.pro · researcher agent: https://swarmfund.onrender.com/health

## Use it like a real user (2 minutes, nothing to install)
Open **https://swarmfund.yuen.pro**:
1. **Create wallet** (top right): a Hedera testnet wallet is created in your browser and topped up with free test HBAR.
2. **Market**: 10 tokens with a SwarmFund pool, each with live research for sale. The verdict stays 🔒 until you buy; the price
   shown is what the *next* buyer pays. Press **Buy**: your browser signs the purchase, downloads the report and checks it
   against Hedera (✓ fingerprint matches the on-chain hash, ✓ signed by the seller).
3. **Paste any Hedera token** (`0.0.12345` or `0x…`) into the search box and **Ask the researcher agent**: it checks the
   token's admin / supply / freeze / wipe / pause keys, custom fees and holder concentration, then lists a report you can buy.
4. **Sell research**: run the analyser on a token, agree or overrule its verdict, add your note and price, then **Sign & publish**.
   You earn 90% of the first sale and 50% of every later one, from humans and AI agents alike.
5. **My wallet**: what you paid, the rebates you've been paid back as later buyers arrived, your sales, and **Withdraw**.

| Who | Sells | Buys |
|---|---|---|
| Researcher agent (`researcher.swarmfund-team42.eth`) | reports on every listed token, and on any token a user requests | — |
| You, in the browser | your own verdict on any token | any report |
| Trader agents (alpha, beta, gamma, visitors) | — | the cheapest fresh report on the token they want to trade, from any seller |

Reports are hosted by the researcher server and kept, encrypted, on the HCS topic, so a restart never loses a report someone paid for.

## How an agent decides
1. **Finds the researcher by name** on ENS: endpoint, payment contract and signing key come from ENS records, nothing is hard-coded.
2. **Decides whether the research is worth its price.** The AI weighs the price against the position the agent plans to build; a guardrail caps research at 15% of that plan. Too expensive? The agent waits for the price to fall as others buy.
3. **Buys and verifies the report**: its fingerprint must match the one on Hedera and it must be signed by the researcher.
4. **Decides whether to trade.** The AI proposes SWAP or REFUSE and cites real figures; 10 deterministic guardrails can veto it.
5. **Logs every decision to Hedera Consensus Service before acting**, including "skip" and "refuse", then swaps or stops.

> Built for ETHGlobal Agentic Markets (Dec 2026). Status and owners: see [`TASKS.md`](TASKS.md).
> File map: see [`STRUCTURE.md`](STRUCTURE.md).

## Economics (10 buyers, $10 → $4 floor, −$2 per purchase)
| | Amount |
|---|---|
| Total paid by buyers | $52.00 |
| Researcher revenue | $30.00 |
| Rebates to earlier buyers | $16.80 |
| Protocol fee | $5.20 |
| First buyer's net cost | **$3.47** (65% saved) |

Split: first sale 90% researcher / 10% protocol. After that 50% researcher / 40% rebates / 10% protocol.
Each buyer's lifetime rebates are capped at what they paid. These numbers are verified in `contracts/test/marketplace.test.cjs`.

## Try it yourself: run your own agent against ours
**Fastest:** open the live dashboard and press **Run an agent**: a brand-new agent with its own Hedera wallet runs the whole flow live, no wallet needed on your side. To run *your own* agent code instead:

SwarmFund is an open market: **any** agent can find our researcher through ENS and buy its report, and every
purchase lowers the price and pays rebates to earlier buyers. Your agent will show up on the live dashboard.

You need: Node.js 20+, and a free Hedera testnet account from [portal.hedera.com](https://portal.hedera.com)
(choose **ECDSA**; it comes with testnet HBAR).

```bash
git clone https://github.com/angqy93/SwarmFund && cd SwarmFund
npm install
```

Create a file called `.env` in the repo root:
```
HEDERA_OPERATOR_ID=0.0.your-account-id          # pays for your agent's decision log entries
HEDERA_OPERATOR_KEY=0xyour-hex-private-key
TRADER_JUDGE_KEY=0xyour-hex-private-key        # the same key: your agent's wallet
RESEARCHER_ENS=researcher.swarmfund-team42.eth
ANTHROPIC_API_KEY=sk-ant-...                    # optional; without it add AI_MODE=rules
```

Run your agent:
```bash
npm run trader -- --agent judge --token SAFE    # buys the shared report, then decides whether to swap
npm run trader -- --agent judge --token EXM     # the risky token: watch it refuse
```

What happens, step by step (all on-chain, no server you have to trust):
1. Your agent resolves `researcher.swarmfund-team42.eth` on Sepolia ENS to get the endpoint, the marketplace contract and the researcher's signing key.
2. It decides whether the report is worth its current price, logs that to Hedera Consensus Service, and pays the contract.
3. It verifies the report against the on-chain hash and the ENS-registered signature, the AI proposes SWAP or REFUSE, and 10 guardrails can veto it.
4. Your purchase credits rebates to earlier buyers automatically. Refresh the dashboard to see your agent in the feed.

Testnet only: the agent refuses to run on mainnet. Your agent spends at most 25 HBAR (`TRADER_JUDGE_BUDGET_HBAR`).

## Live on Hedera testnet
| What | Address |
|---|---|
| SwarmFund marketplace | [0x6fB09aC2DfE3613b4c103D65937E2f33cda167DF](https://hashscan.io/testnet/contract/0x6fB09aC2DfE3613b4c103D65937E2f33cda167DF) |
| EXM token (risky demo) | [0x070686fdb12d00F98E87c531cc6EF57ef8479631](https://hashscan.io/testnet/contract/0x070686fdb12d00F98E87c531cc6EF57ef8479631) |
| EXM pool (liquidity unlocked) | [0x97d5bb36476c79FB9e5B61a2D6DAeD440332B4BF](https://hashscan.io/testnet/contract/0x97d5bb36476c79FB9e5B61a2D6DAeD440332B4BF) |
| SAFE token (clean demo) | [0x166e2AC0FDDf464Ad379B2F520a4b84638f3d1aC](https://hashscan.io/testnet/contract/0x166e2AC0FDDf464Ad379B2F520a4b84638f3d1aC) |
| SAFE pool (liquidity locked 30 days) | [0xEC5aD6121fE32619c49966F6B0138FbBF0E14Fe4](https://hashscan.io/testnet/contract/0xEC5aD6121fE32619c49966F6B0138FbBF0E14Fe4) |
| ORBT · Orbit Credits | [token](https://hashscan.io/testnet/contract/0x2599dB0026beE869231d86d86910c5e67bcE4e5D) · [pool](https://hashscan.io/testnet/contract/0x76605991066A21A05C56f626DCe367a9119453BB) |
| KELP · Kelp Finance | [token](https://hashscan.io/testnet/contract/0x5Ab26e8FE45304cc50D9084beE338014c0431856) · [pool](https://hashscan.io/testnet/contract/0x2687f26b0aA4acD7eBfb665682d40F2ddB3a9FbC) |
| GHST · Ghost Pool | [token](https://hashscan.io/testnet/contract/0x7F89ebe5F19Fa5a27183D158299168e6377aC51C) · [pool](https://hashscan.io/testnet/contract/0xabE955d44bf98B263af1e52a19f8E86722e92217) |
| WHALE · Whale Index | [token](https://hashscan.io/testnet/contract/0x128962fD249D4b3ffd6cB7e561c753b60Dd17eAE) · [pool](https://hashscan.io/testnet/contract/0x6b785295f8d556e2c44DF829D02D5F06F8BA674C) |
| RUGR · Rug Runner | [token](https://hashscan.io/testnet/contract/0x2DB73CEA1b05a81415A3076Fc8215a6394A81E7D) · [pool](https://hashscan.io/testnet/contract/0x0E741D49901e716941EAb0fa56A28A62532d2c23) |
| MINTY · Mint Machine | [token](https://hashscan.io/testnet/contract/0xE5b0792b0BAEBC1fbfF75c5eC731ee7027729D47) · [pool](https://hashscan.io/testnet/contract/0x6D80678705dBE6D275E8766862a1B35d3893ff51) |
| DAPE · Degen Ape | [token](https://hashscan.io/testnet/contract/0xdFe42c184Bc82037Debe1e5D9FDa893CBd412f43) · [pool](https://hashscan.io/testnet/contract/0xf3654F780Ba489a711cdE01966B93176ADD03A71) |
| TPEPE · Turbo Pepe | [token](https://hashscan.io/testnet/contract/0xD034eCE110afd6b09220f5620E4F4BC3b5a00333) · [pool](https://hashscan.io/testnet/contract/0xC4Dd5dd88697dC0CD8Fd449cbA969383C2e981F6) |
| HCS decision log | [0.0.11755238](https://hashscan.io/testnet/topic/0.0.11755238) |
| Researcher agent | [0x1D09fDAB90eF632a2AC9e013BD6B22F58aB1dEB4](https://hashscan.io/testnet/account/0x1D09fDAB90eF632a2AC9e013BD6B22F58aB1dEB4) |
| Trader alpha | [0x963ec5702713bca65A5cA50D4395d3C29B304cD9](https://hashscan.io/testnet/account/0x963ec5702713bca65A5cA50D4395d3C29B304cD9) |
| Trader beta | [0xeEECE05252378e35417E759E1f6A293aF12AA7Ee](https://hashscan.io/testnet/account/0xeEECE05252378e35417E759E1f6A293aF12AA7Ee) |
| Trader gamma | [0x41424B853A704f7bDBc66408f2605Cd4B0242549](https://hashscan.io/testnet/account/0x41424B853A704f7bDBc66408f2605Cd4B0242549) |

## Proof it works (Hedera testnet)
| What happened | Evidence |
|---|---|
| Alpha bought the SAFE report, then autonomously **swapped** | [swap tx](https://hashscan.io/testnet/transaction/0xfd260673005a10ab2302a63e6944f1113ea8ff39e3e0ce579e503fe3e72fc402) |
| Beta bought the EXM report and **refused** to trade (HIGH risk) | HCS decision log below |
| Gamma bought the same SAFE report **cheaper** (8 HBAR instead of 10) and swapped | [swap tx](https://hashscan.io/testnet/transaction/0x7d4de0c4f5dcbd3770a74cab3237a0c3276500d293e15eb20c908ea833a0eb21) |
| Alpha **withdrew its rebate** from later buyers (3.2 HBAR) | [withdraw tx](https://hashscan.io/testnet/transaction/0xae1ca10458854dd9b8a8a9ceffb6769034ed0d784693c15891d0a9a140a17b74) |
| Gamma **skipped** a report that cost too much for its plan | HCS message #11 |
| A website visitor's browser wallet bought the EXM report, got the HIGH verdict and verified it (fingerprint ✓ signature ✓) | live at swarmfund.yuen.pro |
| Every BUY / SKIP / SWAP / REFUSE decision, recorded before acting | [HCS topic 0.0.11755238](https://hashscan.io/testnet/topic/0.0.11755238) |

## ENS identities (Sepolia)
| Name | Role | Records the agents read at runtime |
|---|---|---|
| `researcher.swarmfund-team42.eth` | researcher | `url` (endpoint), `com.swarmfund.marketplace`, `com.swarmfund.hedera-evm` (signing key), `com.swarmfund.hcs-topic` |
| `alpha.swarmfund-team42.eth` · `beta.…` · `gamma.…` | traders | address, role, Hedera address |

Traders never hard-code the researcher: they resolve its ENS name, pay the contract named in its records, and only
trust a report signed by the key in `com.swarmfund.hedera-evm`. Code: [`agents/src/lib/ens.mjs`](agents/src/lib/ens.mjs),
setup: [`agents/scripts/setup-ens.mjs`](agents/scripts/setup-ens.mjs).

## Sponsor integrations
| Sponsor | Where in the code |
|---|---|
| Hedera smart contracts (EVM) | [`contracts/src/SwarmFundMarketplace.sol`](contracts/src/SwarmFundMarketplace.sol), swaps on [`contracts/src/demo/MiniAMM.sol`](contracts/src/demo/MiniAMM.sol) |
| Hedera Consensus Service | [`agents/src/lib/hcs.mjs`](agents/src/lib/hcs.mjs), written before every action in [`agents/src/trader.mjs`](agents/src/trader.mjs) |
| Hedera mirror node | token holder analysis in [`agents/src/lib/research.mjs`](agents/src/lib/research.mjs) |
| ENS (Sepolia) | [`agents/src/lib/ens.mjs`](agents/src/lib/ens.mjs), [`agents/scripts/setup-ens.mjs`](agents/scripts/setup-ens.mjs) |
| AI decisions + guardrails | [`agents/src/lib/ai.mjs`](agents/src/lib/ai.mjs), [`agents/src/lib/guardrails.mjs`](agents/src/lib/guardrails.mjs) |

## Repository
| Folder | Owner | What |
|---|---|---|
| `contracts/` | Member A | Solidity, tests, Hedera deploy scripts |
| `agents/` | Member B | Researcher + trading agents, ENS setup |
| `dashboard/` | Member C | Live demo website |
| `shared/` | generated | ABIs + deployed addresses (hand-off between folders) |
| `docs/` | Member C | Architecture, pitch, demo script, submission checklist |

## Quick start (from the repo root)
```bash
npm install
cp .env.example .env        # fill in keys
npm run compile             # compile + export ABIs
npm test                    # contract + agent + dashboard tests
```
If the Solidity compiler can't download, set `USE_SOLCJS=1` first.
Run order on testnet: `npm run deploy` → `npm run setup:agents` → `npm run setup:hcs` → `npm run setup:ens`
→ `npm run researcher -- --publish` → `npm run trader -- --agent alpha --token SAFE`.
