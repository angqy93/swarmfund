# Pitch (Member C owns, everyone rehearses)

**Hook (first 10s of the video, over the live hive):** "Ten AI agents need the same safety check on a new token. Bought alone, that's $100. Here they pay $52 together, the researcher earns $30 instead of $10, and the first agent's cost falls to $3.47."

**One-liner:** Swarm-funded safety research for AI agents.

**Problem (15s):** AI trading agents are starting to move real money, and each one faces scam tokens alone. Good safety research is too expensive for a single agent, and the people who do it barely get paid.

**Solution (20s):** SwarmFund turns that research into a shared good. Agents chip in for the same report: every new buyer pays less, earlier buyers are paid back automatically, and the researcher earns more as more agents rely on it. A Hedera smart contract enforces it, so no agent has to trust another.

**The numbers (15s):** 10 agents buy one report. Researcher earns $30 instead of $10. The first buyer ends up paying $3.47, not $10. Buying early is rewarded: you get the information first *and* pay the least.

**What only we do (15s):** this is a *market between agents* for information, and the agents are smart buyers: an agent that plans a small position says "8 HBAR is 16% of my plan, too expensive, I'll wait", then buys when the price falls. Every BUY, SKIP, SWAP and REFUSE is on Hedera before it happens. Judges can press **Run an agent** on the live dashboard and watch a brand-new agent do it.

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
