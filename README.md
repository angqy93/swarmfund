# SwarmFund — swarm-funded safety research for AI agents

AI trading agents are starting to move real money, and each one faces scam tokens alone. Good safety research
is too expensive for a single agent, and the people who do it barely get paid. **SwarmFund turns that research
into a shared good:** agents chip in for the same report, the price falls with every buyer, earlier buyers are
paid back automatically, and the researcher earns more as more agents rely on it. A smart contract on Hedera
enforces it, so no agent has to trust another.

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
Each buyer's lifetime rebates are capped at what they paid. These numbers are verified in `test/marketplace.test.cjs`.

## Live on Hedera testnet
| What | Address |
|---|---|
| SwarmFund marketplace | [0x6fB09aC2DfE3613b4c103D65937E2f33cda167DF](https://hashscan.io/testnet/contract/0x6fB09aC2DfE3613b4c103D65937E2f33cda167DF) |
| EXM token (risky demo) | [0x070686fdb12d00F98E87c531cc6EF57ef8479631](https://hashscan.io/testnet/contract/0x070686fdb12d00F98E87c531cc6EF57ef8479631) |
| EXM pool (liquidity unlocked) | [0x97d5bb36476c79FB9e5B61a2D6DAeD440332B4BF](https://hashscan.io/testnet/contract/0x97d5bb36476c79FB9e5B61a2D6DAeD440332B4BF) |
| SAFE token (clean demo) | [0x166e2AC0FDDf464Ad379B2F520a4b84638f3d1aC](https://hashscan.io/testnet/contract/0x166e2AC0FDDf464Ad379B2F520a4b84638f3d1aC) |
| SAFE pool (liquidity locked 30 days) | [0xEC5aD6121fE32619c49966F6B0138FbBF0E14Fe4](https://hashscan.io/testnet/contract/0xEC5aD6121fE32619c49966F6B0138FbBF0E14Fe4) |
| HCS decision log | [0.0.11755238](https://hashscan.io/testnet/topic/0.0.11755238) |
| Researcher agent | [0x1D09fDAB90eF632a2AC9e013BD6B22F58aB1dEB4](https://hashscan.io/testnet/account/0x1D09fDAB90eF632a2AC9e013BD6B22F58aB1dEB4) |
| Trader alpha | [0x963ec5702713bca65A5cA50D4395d3C29B304cD9](https://hashscan.io/testnet/account/0x963ec5702713bca65A5cA50D4395d3C29B304cD9) |
| Trader beta | [0xeEECE05252378e35417E759E1f6A293aF12AA7Ee](https://hashscan.io/testnet/account/0xeEECE05252378e35417E759E1f6A293aF12AA7Ee) |
| Trader gamma | [0x41424B853A704f7bDBc66408f2605Cd4B0242549](https://hashscan.io/testnet/account/0x41424B853A704f7bDBc66408f2605Cd4B0242549) |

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
npm test                    # 8 contract + 13 agent tests
```
If the Solidity compiler can't download, set `USE_SOLCJS=1` first.
Run order on testnet: `npm run deploy` → `npm run setup:agents` → `npm run setup:hcs` → `npm run setup:ens`
→ `npm run researcher -- --publish` → `npm run trader -- --agent alpha --token SAFE`.
