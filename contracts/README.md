# contracts/ — Member A (Blockchain & Hedera)

Solidity contracts, tests, and every script that touches Hedera directly.

## What's here
| Path | Status | What it does |
|---|---|---|
| `src/SwarmFundMarketplace.sol` | ✅ done | Declining price, 90/10 first sale, 50/40/10 split, capped rebates, pull withdrawals |
| `src/demo/TestToken.sol` | ✅ done | Demo ERC-20 (EXM risky, SAFE clean) |
| `src/demo/MiniAMM.sol` | ✅ done | Constant-product pool on Hedera testnet; optional liquidity lock |
| `test/marketplace.test.cjs` | ✅ 8 passing | Economics, caps, rejections, withdrawals, AMM slippage |
| `scripts/export-abi.cjs` | ✅ done | Copies ABIs to `shared/abi/` (runs on `npm run compile`) |
| `scripts/deploy-hedera.cjs` | 🟡 **A2** ready to run | Deploy everything, write `shared/deployments/hedera-testnet.json` |
| `scripts/setup-agents.mjs` | 🟡 **A3** ready to run | Create + fund agent wallets → `.env.agents` |
| `scripts/create-hcs-topic.mjs` | 🟡 **A4** ready to run | Create HCS audit topic |

All three Hedera scripts are written and tested on a local chain; they just need to be run against testnet.

## Commands (from repo root)
```bash
npm install
npm run compile         # compile + export ABIs to shared/abi
npm test                # all tests (contracts + agents)
npm run deploy          # A2 → Hedera testnet
npm run setup:agents    # A3
npm run setup:hcs       # A4
```
If the Solidity compiler can't download: prefix with `USE_SOLCJS=1` (e.g. `USE_SOLCJS=1 npm test`).
On Windows PowerShell: `$env:USE_SOLCJS=1; npm test`.

## Hedera units (the #1 source of bugs)
- Tx `value` through Hashio/ethers = **weibar** → `ethers.parseEther("20")` = 20 HBAR
- Inside contracts `msg.value` = **tinybar** → 20 HBAR = `2_000_000_000`
- Report prices passed to `publishReport` are tinybars.

## Done when
`shared/deployments/hedera-testnet.json` exists with real addresses + `hcsTopic`, `.env.agents` has 4 funded wallets, and every address opens on HashScan.
