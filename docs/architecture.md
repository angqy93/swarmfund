# Architecture

```
                         ┌──────────────────────── ENS (Sepolia) ────────────────────────┐
                         │ researcher.<name>.eth  url · marketplace · hedera-evm · topic │
                         │ alpha / beta / gamma.<name>.eth                               │
                         └───────────────┬───────────────────────────────────────────────┘
                                         │ resolve (live)
 ┌──────────────┐  publishReport   ┌─────▼──────────────┐  buy() at falling price   ┌───────────────┐
 │  Researcher  ├─────────────────▶│ SwarmFundMarketplace│◀─────────────────────────┤ Trader agents │
 │  agent       │                  │ (Hedera testnet)    │  rebates → earlier buyers │ alpha/beta/γ  │
 │  :8787       │◀─ signed request ┤ hasPurchased()      │                           │               │
 └──────┬───────┘   → full report  └─────────────────────┘                           └──────┬────────┘
        │ reads token + pool state                                                          │
        ▼                                                                                   ▼
 ┌──────────────┐  Transfer logs (mirror node)                       LLM proposes → guardrails decide
 │ EXM / SAFE   │◀─────────────────────────────────────────────────── HCS audit message (before acting)
 │ MiniAMM pools│◀─────────────────────────── swapExactNativeForTokens (if allowed) ────────┘
 └──────────────┘
 Dashboard (static): marketplace events + HCS mirror-node messages + ENS records, refreshed every 10s
```

## Trust model
- **Pricing and payouts:** only the contract. Parameters are immutable after publishing; payouts are pull-based.
- **Report authenticity:** buyer recomputes the canonical-JSON hash, compares it with the on-chain hash, and checks the signature against the researcher's ENS `com.swarmfund.hedera-evm` record.
- **Money decisions:** the LLM only proposes. `guardrails.mjs` (10 deterministic checks) can veto; testnet-only is enforced.
- **Auditability:** every DECISION is written to HCS before execution; if the write fails, no trade happens.

## Economics
`P_n = max(Pmin, P0 − d·(n−1))` with P0 = 10, Pmin = 4, d = 2 (HBAR on testnet).
First sale: 90% researcher / 10% protocol. Later sales: 50% researcher / 40% split equally among previous buyers / 10% protocol.
Each buyer's lifetime rebates ≤ what they paid; excess goes to the researcher.
