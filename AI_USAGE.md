# AI usage (required by ETHGlobal) — Member C keeps this up to date

| Tool | Used for | Human contribution |
|---|---|---|
| Claude (claude.ai) | Ideation, project structure, initial contracts / agents / tests | Team chose the concept, reviewed and tested the code, ran it on testnet |
| ChatGPT | Concept critique, requirements spec, economic model | Team compared options and made final decisions |
| _add yours_ | | |

Runtime AI: trading agents call an LLM (`agents/src/lib/ai.mjs`) to *propose* SWAP/REFUSE.
The final decision is made by deterministic guardrails (`agents/src/lib/guardrails.mjs`).
