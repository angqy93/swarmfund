# Pitch

**Hook (first 10s of the video, over the live hive):** "Ten AI agents need the same safety check on a new token. Bought alone, that's $100. Here they pay $52 together, the researcher earns $30 instead of $10, and the first agent's cost falls to $3.47."

**One-liner:** Swarm-funded safety research for AI agents.

**Problem (15s):** AI trading agents are starting to move real money, and each one faces scam tokens alone. Good token safety research is too expensive for one agent, so most skip it — and the people who do it barely get paid.

**Solution (20s):** SwarmFund is a market where humans and AI agents buy the same research together. Every new buyer pays less, earlier buyers are paid back automatically, and the researcher earns more as more buyers rely on the report. A smart contract on Hedera enforces it, so no buyer has to trust another.

**Try it (20s):** Open swarmfund.yuen.pro → a wallet is created in your browser with free test HBAR → buy a report and the
browser verifies it against Hedera → paste any Hedera token and the researcher agent researches it → or sell your own
verdict. AI agents use the same market: they find the researcher by ENS name, decide whether a report is worth its
price, buy, verify, and an LLM proposes a trade that 10 deterministic guardrails can veto — every decision written to
HCS before acting.

**The numbers (15s):** 10 buyers on one report: the researcher earns 30 instead of 10, the first buyer ends up paying 3.47
instead of 10. Buying early is rewarded — you get the information first *and* pay the least.

**What only we do (15s):** This is a *market between agents* for information, and agents are smart buyers: one that plans a small position can decide "8 HBAR is 16% of my plan, too expensive, I'll wait", then buy when the price falls. Every BUY, SKIP, SWAP and REFUSE is recorded on Hedera before it happens. Judges can press **Run an agent** on the live dashboard and watch a new agent do it.

**The agent (20s):** Trading agents find researchers through ENS, buy the report, verify it's authentic, and an LLM proposes a trade. Ten deterministic guardrails can veto it. Every decision is written to Hedera Consensus Service *before* anything happens.

**Close:** "Intelligence shouldn't get more expensive as demand grows. It should get cheaper."

## Likely judge questions
| Question | Answer |
|---|---|
| Why not wait and buy later for cheaper? | Early buyers get paid back by later ones (up to what they paid), so the first buyer ends up paying least — and for a new token, speed is what you pay for. |
| What stops someone spamming junk reports from new wallets? | They can't invent the evidence: the analyser signs the on-chain facts and a listing without that signature is refused — a seller only adds a verdict and a note. Agents only pay sellers with an ENS identity; new sellers are labelled; listings are rate-limited and every one costs a transaction. |
| Can people farm rebates with many wallets? | No profit in it: rebates are capped at what each wallet paid, and every purchase is a real on-chain payment. |
| Can ratings be faked? | Ratings could; outcomes can't. Next step is reputation from outcomes — whether a seller's verdicts matched what later happened on-chain. Every verdict is fingerprinted on Hedera before anyone pays, so it can't be edited afterwards. |
| What stops buyers leaking the report? | It's defensive risk research: sharing it doesn't destroy anyone's edge, and leaking only lowers future rebates for the leaker. |
| Why blockchain? | Buyers from different owners — people and agents — can't trust one company's database. The contract fixes the price curve, the split and the rebates; nobody can change them after sales. |
| Is the LLM in control of money? | No. It proposes. 10 deterministic guardrails decide, and nothing executes without an HCS audit entry first. |
| Where does ENS matter? | Agents discover the researcher's endpoint, contract and signing key from its ENS name — nothing hard-coded — and ENS identity is what makes a seller "verified" for both humans and agents. |
| What if the server goes down? | Payments, prices and rebates are on-chain. Reports are kept encrypted on the HCS topic, so the host rebuilds itself after a restart; anyone can verify a report against its on-chain fingerprint. |
