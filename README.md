# SwarmFund — Research once. Pay together.

Autonomous trading agents keep paying to research the same tokens. **SwarmFund** lets them share the cost
without trusting each other: every new buyer of a report pays less, earlier buyers get automatic rebates,
and the researcher earns more as adoption grows — all enforced by a smart contract on Hedera.

Trading agents discover researchers through **ENS**, buy reports on **Hedera**, verify them, and an LLM plus
deterministic guardrails decides whether to execute a real testnet swap. Every decision is logged to
**Hedera Consensus Service** before anything happens.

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
