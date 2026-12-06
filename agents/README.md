# agents/ — Member B (Agents & ENS)

The autonomous agents and their ENS identities.

## What's here
| Path | Status | What it does |
|---|---|---|
| `src/researcher.mjs` | ✅ run on testnet | Analyses EXM/SAFE on-chain, publishes signed reports, serves them only to verified on-chain buyers |
| `src/trader.mjs` | ✅ run on testnet | ENS discovery → buy → verify hash + signature → LLM proposal → guardrails → HCS audit → swap or refuse |
| `src/withdraw.mjs` | ✅ run on testnet | Withdraw rebates / revenue |
| `src/lib/config.mjs` | 🟡 | Env, providers, HBAR units, loads `shared/abi` + `shared/deployments` |
| `src/lib/ens.mjs` | 🟡 | Live ENS resolution — the text-record keys the agents expect |
| `src/lib/hcs.mjs` | 🟡 | HCS topic + signed audit messages |
| `src/lib/research.mjs` | 🟡 | Token analysis + deterministic risk score |
| `src/lib/ai.mjs` | 🟡 | LLM decision (Anthropic / OpenAI / labelled rules-only) |
| `src/lib/guardrails.mjs` | ✅ tested | 10 checks that can veto any trade |
| `src/lib/venue.mjs` | 🟡 | Market snapshot + swap on MiniAMM |
| `test/*.test.mjs` | ✅ 24 passing | Guardrails, smart buyer, AI parsing, risk scoring, report hashing, HCS message size |
| `scripts/setup-ens.mjs` | ✅ run on Sepolia | Writes agent subname records (ENSv2) into the parent name's resolver, then checks they resolve |

## Commands (from repo root)
```bash
npm run setup:ens                                  # B1 (after A2–A4)
npm run researcher -- --publish                    # B2: publish fresh reports, then serve on :8787
npm run trader -- --agent alpha --token SAFE       # B4: expect SWAP
npm run trader -- --agent beta  --token EXM        # B4: expect REFUSE
npm run trader -- --agent gamma --token SAFE       # B4: pays less, alpha earns a rebate
npm run withdraw -- --key TRADER_ALPHA_KEY         # B5: rebate withdrawal
```

## Needs before it can run
- From Member A: `shared/deployments/hedera-testnet.json`, `shared/abi/*`, `.env.agents`
- From you: `.env` → `RESEARCHER_ENS`, `SEPOLIA_PRIVATE_KEY`, `ANTHROPIC_API_KEY` (or `AI_MODE=rules`)
- The researcher must be reachable at the URL in its ENS `url` record (use a tunnel such as `npx localtunnel --port 8787`).

## Before recording the demo (do all steps within 1 hour of filming)
Traders only trade on reports **less than 1 hour old**, so publish fresh ones right before filming.
1. **Researcher window** ("SwarmFund researcher - keep open"): press Ctrl+C, then run
   `npm run researcher -- --publish` and leave it open.
2. **Tunnel window**: the tunnel dies whenever the researcher restarts, so start it again *after* step 1:
   `npx localtunnel --port 8787 --subdomain swarmfund-team42`
   If it prints a different URL than `RESEARCHER_PUBLIC_URL` in `.env.agents`, update that line and run `npm run setup:ens`.
3. **Reset the agents' spending tallies** (each agent stops at 25 HBAR of lifetime spend; these are local notes, not on-chain):
   `Remove-Item agents\data\journal-*.json`
4. Run the demo in this order (each line is one command from the "Commands" list):
   - `trader --agent alpha --token SAFE`: buys the SAFE report at 10 (15% cap of its 100 HBAR plan = 15), then **swaps**
   - `trader --agent gamma --token SAFE`: report now 8 HBAR, gamma plans only 50 HBAR (cap 7.5), so it **skips and waits**
   - `trader --agent beta --token SAFE`: buys at 8; alpha gets its first rebate
   - `trader --agent gamma --token SAFE`: price is now 6, under gamma's cap, so it **buys** and swaps; alpha is rebated again
   - `trader --agent beta --token EXM`: buys the EXM report, HIGH risk, **refuses** to trade
   - `withdraw --key TRADER_ALPHA_KEY`: alpha collects its rebates
   `.env.agents` must contain `TRADER_GAMMA_EXPOSURE_HBAR=50` for gamma's skip.

For the judging window run the researcher with
`npm run researcher -- --publish --republish-min 50 --demo`
- `--republish-min 50` keeps reports fresh (traders refuse reports older than 1 hour).
- `--demo` turns on the dashboard's **Run an agent** button: each click creates a brand-new agent wallet, funds it with 14 HBAR from the operator account (`HEDERA_OPERATOR_EVM_KEY`), and runs the real trader. Limits: one run at a time, 60 s cool-down, 40 runs in total, pauses if the operator drops below 60 HBAR (`DEMO_COOLDOWN_SEC`, `DEMO_MAX_RUNS`, `DEMO_FUND_HBAR`, `DEMO_MIN_OPERATOR_HBAR`). Visitor wallets are saved in `agents/data/visitors.json`.
Both windows must stay open while judges use the live demo. Closing the Claude app does not stop them.

## Done when
One **real** SWAP and one REFUSE are on HashScan, both decisions are on the HCS topic, and a later buyer's purchase credited a rebate to an earlier buyer.
