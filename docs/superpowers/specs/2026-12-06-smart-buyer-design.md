# Smart buyer + sharper story — design (6 Dec 2026)

## Why
Other teams in the Hedera "Smartest DeFi Agent" track already have ENS names, guardrails and an HCS audit log.
Our unique idea is the **market between agents**: research gets cheaper as more agents buy it, early buyers get rebates.
The smart buyer makes that idea *smart*: the agent decides whether research is worth its price.

## Approaches considered
1. **Planned position (chosen).** Each agent has a planned exposure (e.g. 100 HBAR to build over time; today's 0.5 HBAR is the first slice because demo pools are tiny). Research is worth buying only if its price ≤ `maxResearchPct` (15%) of that plan. Gives a visible "too expensive, I'll wait" moment.
2. Shared protection only (no new numbers): simpler, but the agent never says no. Rejected: no smart moment.
3. Real exchange (SaucerSwap): rejected for now; makes us look more like competitors, testnet liquidity unreliable.

## Design
- New policy fields: `plannedExposureHbar` (default 100, env `TRADER_<AGENT>_EXPOSURE_HBAR`), `maxResearchPct` (default 15).
- Before buying a report, the AI proposes **BUY** or **SKIP** (reasoning cites price, plan, share). Rules-only mode and AI failures fall back to the same rule.
- Deterministic research guardrails decide: `research-worth-it` (price ≤ 15% of plan), `within-budget`, `model-approves`.
- The decision is written to HCS as `type: "RESEARCH"` **before** any payment. SKIP = no payment, agent exits ("waiting for the price to fall").
- Demo: alpha (plan 100) buys at 10 → gamma (plan 50, cap 7.5) **skips at 8** → beta buys the SAFE report at 8 → gamma retries at 6 and **buys**; alpha has now been rebated twice.

## Non-goals
No learning loop, no new contracts, no dashboard code (Member C owns it; a change list is in TASKS.md).
