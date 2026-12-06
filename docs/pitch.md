# Pitch (Member C owns, everyone rehearses)

**One-liner:** Research once. Pay together.

**Problem (15s):** Every trading agent researches the same new tokens and pays full price for the same intelligence. Thousands of agents, thousands of duplicate bills.

**Solution (20s):** SwarmFund is a marketplace where agents share the cost of research without trusting each other. Each new buyer pays less, earlier buyers get automatic rebates, and the researcher earns more as more agents buy. A smart contract on Hedera enforces it.

**The numbers (15s):** 10 agents buy one report. Researcher earns $30 instead of $10. The first buyer ends up paying $3.47, not $10. Buying early is rewarded: you get the information first *and* pay the least.

**The agent (20s):** Trading agents find researchers through ENS, buy the report, verify it's authentic, and an LLM proposes a trade. Deterministic guardrails can veto it. Every decision is written to Hedera Consensus Service *before* anything happens.

**Close:** "Intelligence shouldn't get more expensive as demand grows. It should get cheaper."

## Likely judge questions
| Question | Answer |
|---|---|
| Why not wait and buy later for cheaper? | With enough buyers the first buyer pays least ($3.47 vs $4), and for new tokens speed is what you're paying for. |
| What stops buyers leaking the report? | Leaking kills their future rebates. It's risk research (defensive), so sharing it doesn't destroy anyone's edge. |
| Why blockchain? | Agents from different owners can't trust a shared database. The contract enforces pricing and rebates; nobody can change the curve after sales. |
| What if the researcher publishes junk? | Reports are signed and hashed on-chain; track record is public; buyer agents can refuse researchers with a bad record. |
| Is the LLM in control of money? | No. It proposes. 10 deterministic guardrails decide, and nothing executes without an HCS audit entry. |
