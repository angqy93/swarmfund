# AI usage (required by ETHGlobal) — Member C keeps this up to date

| Tool | Used for | Human contribution |
|---|---|---|
| Claude (claude.ai) | Ideation, project structure, initial contracts / agents / tests | Team chose the concept, reviewed and tested the code, ran it on testnet |
| ChatGPT | Concept critique, requirements spec, economic model | Team compared options and made final decisions |
| _add yours_ | | |

Runtime AI: trading agents call an LLM (`agents/src/lib/ai.mjs`) twice: to *propose* BUY/SKIP on a research report
(is it worth its price?) and SWAP/REFUSE on the trade. Final decisions are made by deterministic guardrails
(`agents/src/lib/guardrails.mjs`). Without an API key the agents run a clearly labelled rules-only mode.
