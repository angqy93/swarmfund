# SwarmFund — Project Structure

**Why it's laid out this way:** one top-level folder per team member, so the three of you never edit the same
files. The only shared hand-off point is `shared/` (addresses + ABIs), which only Member A's scripts write.

Legend: ✅ done & tested · 🟡 written, not yet run on testnet · ⬜ TODO (spec is in the file header) · `(gen)` generated

```
SwarmFund/
│
├── README.md                    ⬜ C   Final pitch README for judges (fill in links at the end)
├── STRUCTURE.md                 ✅     ← you are here
├── TASKS.md                     ✅     Team tracker — update your rows as you work
├── AI_USAGE.md                  🟡 C   How AI tools were used (ETHGlobal requirement)
├── .env.example                 ✅     Copy to .env; every variable explained
├── .gitignore                   ✅     .env, .env.agents, build output, agents/data are never committed
├── package.json                 ✅     npm workspaces + shortcut commands (run everything from the root)
│
├── contracts/  ─────────────── MEMBER A · Blockchain & Hedera
│   ├── README.md                ✅     What to do in this folder
│   ├── package.json · hardhat.config.cjs   ✅  Hedera testnet (296) + Sepolia networks
│   ├── src/
│   │   ├── SwarmFundMarketplace.sol   ✅  The core: declining price + rebates + pull withdrawals
│   │   └── demo/TestToken.sol · MiniAMM.sol   ✅  Demo tokens + swap pool on Hedera testnet
│   ├── test/marketplace.test.cjs      ✅  8 passing ($52 / $30 / $16.80 / $5.20 verified)
│   └── scripts/
│       ├── export-abi.cjs             ✅  compile → shared/abi/
│       ├── deploy-hedera.cjs          ✅ A2  deploy → shared/deployments/ + dashboard/config.js
│       ├── setup-agents.mjs           ✅ A3  create + fund 4 agent wallets → .env.agents
│       ├── create-hcs-topic.mjs       ✅ A4  HCS audit topic → shared/deployments/
│       └── lib/output.cjs             ✅     writes shared/deployments + dashboard/config.js
│
├── agents/  ────────────────── MEMBER B · Agents & ENS
│   ├── README.md                ✅     What to do in this folder
│   ├── package.json             ✅
│   ├── src/
│   │   ├── researcher.mjs       🟡     analyse tokens → signed report on-chain → serve to buyers only
│   │   ├── trader.mjs           🟡     ENS → buy → verify → LLM → guardrails → HCS → swap/refuse
│   │   ├── withdraw.mjs         🟡     withdraw rebates / revenue
│   │   └── lib/  config · ens · hcs · research · ai · guardrails · venue   🟡 (guardrails ✅ tested)
│   ├── scripts/setup-ens.mjs    ⬜ B1  subnames + text records on Sepolia
│   ├── test/guardrails.test.mjs ✅     13 passing
│   └── data/                    (gen)  reports + trader journals (git-ignored)
│
├── dashboard/  ─────────────── MEMBER C · Live demo
│   ├── README.md                ✅     What to do in this folder
│   ├── index.html · styles.css  ⬜ C1  layout (skeleton in place)
│   ├── app.js                   ⬜ C2  live data: contract events · HCS feed · ENS (stubs + instructions)
│   ├── config.example.js        ✅     shape of config.js
│   └── config.js                (gen)  written by Member A's scripts
│
├── shared/  ────────────────── HAND-OFF (written by A's scripts, read by B and C)
│   ├── README.md                ✅
│   ├── abi/*.json               ✅ (gen)  contract ABIs
│   └── deployments/
│       ├── hedera-testnet.example.json  ✅  exact shape
│       └── hedera-testnet.json          (gen) live addresses + HCS topic
│
└── docs/  ──────────────────── MEMBER C (everyone reads)
    ├── architecture.md          ✅     diagram, trust model, economics
    ├── pitch.md                 ✅     pitch + answers to judge questions
    ├── demo-script.md           ✅     4-minute video, second by second
    └── submission-checklist.md  ✅     every prize requirement + links to fill in
```

## How work flows between the three of you
```
 A: deploy (A2) ─► shared/deployments + shared/abi ─┬─► B: ENS (B1) ─► researcher (B2) ─► traders (B4: SWAP + REFUSE)
    wallets (A3) ─► .env.agents (shared privately)  │                                         │
    HCS topic (A4) ─────────────────────────────────┘                                         ▼
 C: dashboard layout NOW with config.example.js ───────────────► plug in real config.js ─► live URL (C3) ─► video (C6)
```
C does not need to wait for anyone to start. B can write `setup-ens.mjs` while A deploys.

## Rules so you don't break each other's work
1. Stay in your own folder. Need a change in someone else's? Tell them or write it under Blockers in `TASKS.md`.
2. `git pull --rebase` before you start, commit small and often, push every time something works.
3. Never commit `.env` / `.env.agents`. Share keys privately (e.g. DM), never in the repo.
4. After any contract change: `npm run compile` and commit `shared/abi/`.
